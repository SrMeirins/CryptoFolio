import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../db/client';
import {
  transactionFieldsSchema, transactionUpdateSchema, sendZodError,
  respondWithFifoRecalc, transactionIdSchema, type TransactionFields, registrarFalloFifo,
} from './transactionsShared';
import { conRecalculo, RecalculoFallido } from '../../modules/fifo/engine';
import { ActivoEnConflicto } from '../../modules/prices/catalogoCoinGecko';
import { recordarCoinGeckoId } from '../../modules/prices/coingeckoIds';
import { prepararOperacion, escribirOperacion } from './transactionsInsert';
import { requestLivePriceResync } from '../../modules/prices/liveFeed';

const router = Router();

const AVISO_NO_BORRADA = 'La operación no se ha borrado porque el FIFO no se pudo recalcular. Inténtalo de nuevo o ejecuta el FIFO en Ajustes, Datos, Mantenimiento.';

/**
 * Crea (`editId` null) o actualiza una operación manual. Responde 400 si no se
 * puede guardar, 404 si la que se edita no existe y 409 si el activo del
 * catálogo choca con otro del mismo símbolo; si no, recalcula el FIFO.
 */
async function guardarOperacion(res: Response, data: TransactionFields, editId: string | null, contexto: string): Promise<void> {
  const op = await prepararOperacion(data, editId);
  if ('error' in op) { res.status(400).json({ error: op.error }); return; }
  let escrito: Awaited<ReturnType<typeof escribirOperacion>>;
  try {
    // El alta del activo del catálogo y la operación, en la misma transacción (#551).
    escrito = await db.transaction(client => escribirOperacion(client, op, editId));
  } catch (e) {
    if (!(e instanceof ActivoEnConflicto)) throw e;
    res.status(409).json({ error: `${e.message}. Elígelo de tu lista o cambia su id de CoinGecko en Ajustes, Activos.` });
    return;
  }
  if (escrito.id === null) { res.status(404).json({ error: 'Transacción no encontrada' }); return; }
  if (op.activoCatalogo && escrito.idCatalogoEscrito) recordarCoinGeckoId(op.fila.asset, op.activoCatalogo.id);

  // Un activo nuevo dado de alta por la transacción debe entrar en el feed en vivo (#149)
  requestLivePriceResync();
  // Recalcular FIFO de forma síncrona: devolvemos el resultado al cliente
  await respondWithFifoRecalc(res, contexto, escrito.id);
}

// ── POST /api/transactions/manual ─────────────────────────────────────────
router.post('/manual', async (req: Request, res: Response) => {
  const validation = transactionFieldsSchema.safeParse(req.body);
  if (!validation.success) {
    sendZodError(res, validation.error);
    return;
  }
  await guardarOperacion(res, validation.data, null, 'POST /api/transactions/manual');
});

// ── PUT /api/transactions/:id (editar una transacción) ────────────────────
// Una importada guarda su original en la primera edición (#378).
router.put('/:id', async (req: Request, res: Response) => {
  const idCheck = transactionIdSchema.safeParse(req.params.id);
  if (!idCheck.success) { sendZodError(res, idCheck.error); return; }

  const validation = transactionUpdateSchema.safeParse(req.body);
  if (!validation.success) {
    sendZodError(res, validation.error);
    return;
  }
  const existe = await db.query('SELECT id FROM transactions WHERE id = $1', [idCheck.data]);
  if (existe.rows.length === 0) {
    res.status(404).json({ error: 'Transacción no encontrada' });
    return;
  }
  await guardarOperacion(res, validation.data, idCheck.data, 'PUT /api/transactions/:id');
});

// ── PATCH /api/transactions/:id/perdida-justificada ───────────────────────
// Marca una pérdida (LOST) como justificada (#708): solo así computa como
// pérdida patrimonial (art. 33.5.a LIRPF). Es una anotación del usuario, no un
// cambio del dato importado. Cambio y recálculo en la misma transacción
// (#703): si el FIFO falla, la marca no se guarda.
const perdidaJustificadaSchema = z.object({ justificada: z.boolean({ error: 'justificada debe ser true o false' }) }).strict();

router.patch('/:id/perdida-justificada', async (req: Request, res: Response) => {
  const idCheck = transactionIdSchema.safeParse(req.params.id);
  if (!idCheck.success) { sendZodError(res, idCheck.error); return; }
  const body = perdidaJustificadaSchema.safeParse(req.body);
  if (!body.success) { sendZodError(res, body.error); return; }

  try {
    // Un único UPDATE condicionado a LOST, dentro de la transacción del
    // recálculo: sin una lectura previa que otra petición pueda adelantar.
    // Si no toca ninguna fila no se recalcula y se dice por qué.
    const { valor, fifo } = await conRecalculo(async client => {
      const r = await client.query(
        `UPDATE transactions SET perdida_justificada = $2, updated_at = NOW() WHERE id = $1 AND operation_type = 'LOST'`,
        [idCheck.data, body.data.justificada]);
      if (r.rowCount) return 'ok' as const;
      const existe = await client.query('SELECT 1 FROM transactions WHERE id = $1', [idCheck.data]);
      return existe.rows.length === 0 ? 'no-existe' as const : 'no-lost' as const;
    }, async v => v === 'ok');
    if (valor === 'no-existe') { res.status(404).json({ error: 'Transacción no encontrada' }); return; }
    if (valor === 'no-lost') { res.status(400).json({ error: 'Solo una pérdida se puede marcar como justificada' }); return; }
    res.json({ success: true, fifo });
  } catch (err) {
    if (!(err instanceof RecalculoFallido)) throw err;
    registrarFalloFifo('PATCH /api/transactions/:id/perdida-justificada', err);
    res.json({ success: false, fifo: null, fifoError: 'No se ha guardado: el FIFO no se pudo recalcular. Inténtalo de nuevo o ejecuta el FIFO en Ajustes, Datos, Mantenimiento.' });
  }
});

// ── DELETE /api/transactions/:id ──────────────────────────────────────────
router.delete('/:id', async (req: Request, res: Response) => {
  const idCheck = transactionIdSchema.safeParse(req.params.id);
  if (!idCheck.success) { sendZodError(res, idCheck.error); return; }
  const id = idCheck.data;

  const tx = await db.query('SELECT manually_added FROM transactions WHERE id = $1', [id]);
  if (tx.rows.length === 0) {
    res.status(404).json({ error: 'Transacción no encontrada' });
    return;
  }
  if (!tx.rows[0].manually_added) {
    res.status(403).json({ error: 'Solo se pueden borrar transacciones manuales desde aquí.' });
    return;
  }

  // Borrado y recálculo en la misma transacción (#703): quitar los lotes y
  // consumos de la operación deja el FIFO a medias hasta recalcular, así que si
  // el recálculo falla la operación no se borra y todo queda como estaba.
  try {
    const { fifo } = await conRecalculo(async (client) => {
      await client.query(
        `DELETE FROM fifo_lot_consumptions
         WHERE consuming_transaction_id = $1
            OR lot_id IN (SELECT id FROM fifo_lots WHERE open_transaction_id = $1)`,
        [id]
      );
      await client.query('DELETE FROM fifo_lots WHERE open_transaction_id = $1', [id]);
      await client.query('DELETE FROM transactions WHERE id = $1', [id]);
    });
    res.json({ success: true, fifo });
  } catch (err) {
    if (!(err instanceof RecalculoFallido)) throw err;
    registrarFalloFifo('DELETE /api/transactions/:id', err);
    res.json({ success: false, fifo: null, fifoError: AVISO_NO_BORRADA });
  }
});

export default router;
