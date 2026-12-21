import { Router } from 'express';
import { db } from '../../db/client';
import { sendInternalError } from '../../middleware/errorHandler';
import { z } from 'zod';
import { transactionIdSchema } from '../transactions/transactionsShared';
import { avisosDeOperacion, estadoRecalculo, recalcular } from '../../modules/fifo/recalculo';
import { sendZodError } from '../../modules/validation/zodErrors';
import { fifoSummary, summaryDiff } from '../../modules/fifo/fifoSummary';

const router = Router();
const avisosParamsSchema = z.object({ txId: transactionIdSchema });

// POST /api/fifo/run — Ejecutar el motor FIFO completo.
// runFifoEngine() serializa ejecuciones concurrentes con
// pg_advisory_xact_lock() dentro de su propia transacción (confirmado en
// fifo/engine.ts, preexistente) — no hay condición de carrera real que
// corregir aquí pese a la ausencia de lock explícito en este endpoint.
// GET /api/fifo/estado (#712): si las cifras están pendientes de recálculo.
router.get('/estado', async (_req, res) => {
  try {
    res.json(await estadoRecalculo());
  } catch (e) {
    sendInternalError(res, e, 'GET /api/fifo/estado');
  }
});

// GET /api/fifo/avisos/:txId (#713): avisos de una operación guardada (comisión
// mayor que lo cobrado, #704; sin precio, #706) en el último recálculo. Se pide
// cuando el estado vuelve a «ok» tras guardarla. Los avisos viven en memoria y
// son solo los del último recálculo: se pierden al reiniciar el servidor y otro
// recálculo (cualquier escritura posterior) los sustituye. Los de falta de
// precio quedan además en fifo_sin_precio, que es lo que enseña Fiscal.
router.get('/avisos/:txId', (req, res) => {
  const id = avisosParamsSchema.safeParse(req.params);
  if (!id.success) { sendZodError(res, id.error); return; }
  res.json({ avisos: avisosDeOperacion(id.data.txId) });
});

router.post('/run', async (_req, res) => {
  try {
    const result = await recalcular();
    res.json({ success: true, ...result });
  } catch (e) {
    sendInternalError(res, e, 'POST /api/fifo/run');
  }
});

// POST /api/fifo/run/stream (#454): lo mismo, con el avance en SSE y, al
// acabar, el resumen antes y después (lotes, consumos, faltantes, plusvalía).
router.post('/run/stream', async (_req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  const flushable = res as typeof res & { flush?: () => void };
  const send = (event: Record<string, unknown>) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    flushable.flush?.();
  };
  // Mantiene viva la conexión mientras se esperan precios (ver importsConfirm.ts).
  const heartbeat = setInterval(() => {
    try { res.write(': keepalive\n\n'); flushable.flush?.(); } catch { /* conexión ya cerrada */ }
  }, 10000);
  try {
    const before = await fifoSummary(db);
    send({ phase: 'precios' });
    // Como mucho un evento por cada 1 % del total, para no saturar el stream.
    let last = -1;
    const result = await recalcular((done, total) => {
      const pct = total ? Math.floor((done / total) * 100) : 100;
      if (pct !== last || done === total) { last = pct; send({ phase: 'fifo', done, total }); }
    });
    const after = await fifoSummary(db);
    send({
      phase: 'done', before, after, diff: summaryDiff(before, after),
      errors: result.errors.length, warnings: result.warnings.length,
      // Comisión mayor que lo cobrado (#704): activo, día y exceso, sin ids.
      comisionesMayores: result.comisionesMayores.map(({ asset, fecha, excesoEur }) => ({ asset, fecha, excesoEur })),
    });
  } catch (e) {
    console.error('[fifo/run/stream]', (e as Error).message);
    send({ phase: 'error', message: 'No se pudo recalcular el FIFO' });
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

export default router;
