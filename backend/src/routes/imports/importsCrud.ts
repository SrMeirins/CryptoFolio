import { Router, Request, Response } from 'express';
import { importCsvFile } from '../../modules/csv/importer';
import { Exchange, isExchange } from '../../modules/csv/exchanges';
import { conRecalculo, RecalculoFallido } from '../../modules/fifo/engine';
import { registrarFalloFifo } from '../transactions/transactionsShared';
import { db } from '../../db/client';
import { uploadCsv } from './importsValidation';

const router = Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// POST /api/imports — import directo sin SSE (usado por integraciones/scripts,
// no por la UI principal que usa /confirm). Mismo criterio de mensajes de
// error intencionados que /preview — ver comentario en importsPreview.ts.
router.post('/', uploadCsv, async (req: Request, res: Response) => {
  if (!req.file) { res.status(400).json({ error: 'No se recibió ningún archivo' }); return; }
  const exchange: Exchange = isExchange(req.body.exchange) ? req.body.exchange : 'binance';
  try {
    const result = await importCsvFile(req.file.buffer, req.file.originalname, {}, {}, undefined, undefined, exchange);
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    const message = (err as Error).message;
    if (message.includes('ya fue importado')) { res.status(409).json({ error: message }); return; }
    res.status(422).json({ error: message });
  }
});

// GET /api/imports
router.get('/', async (_req: Request, res: Response) => {
  const result = await db.query(
    `SELECT
       ci.id,
       ci.filename,
       ci.imported_at,
       ci.row_count,
       ci.skipped_count,
       ci.exchange,
       ci.desfase_horas,
       ci.tipo,
       COUNT(t.id) AS transaction_count,
       COALESCE(MIN(t.timestamp), ci.periodo_desde::timestamp AT TIME ZONE 'UTC') AS date_from,
       COALESCE(MAX(t.timestamp), ci.periodo_hasta::timestamp AT TIME ZONE 'UTC') AS date_to,
       COUNT(CASE WHEN t.operation_type = 'BUY' THEN 1 END) AS buy_count,
       COUNT(CASE WHEN t.operation_type = 'SELL' THEN 1 END) AS sell_count,
       COUNT(CASE WHEN t.operation_type = 'WITHDRAW' THEN 1 END) AS withdraw_count,
       COUNT(CASE WHEN t.operation_type = 'DEPOSIT_FIAT' THEN 1 END) AS deposit_count
     FROM csv_imports ci
     LEFT JOIN transactions t ON t.import_id = ci.id
     GROUP BY ci.id
     ORDER BY ci.imported_at DESC`
  );
  res.json(result.rows);
});

// DELETE /api/imports/:id
router.delete('/:id', async (req: Request, res: Response) => {
  const { id } = req.params;
  // Id validado (#316): uno mal formado hacía fallar la consulta con un 500.
  if (!UUID_RE.test(id)) { res.status(400).json({ error: 'Id de importación inválido' }); return; }

  // Borrado y recálculo en la misma transacción (#703): si el recálculo falla,
  // la importación sigue entera y el FIFO, como estaba. Antes se confirmaba el
  // borrado, fallaba el recálculo con un 500 y los lotes quedaban a medias.
  // Se recalcula siempre que queden transacciones (#316): antes solo si quedaban
  // importaciones, y con transacciones manuales sus lotes quedaban con cantidades
  // consumidas por ventas ya borradas.
  // Una importación de retiradas (#548) no tiene operaciones: quitarla no toca el FIFO.
  try {
    await conRecalculo(async (client) => {
      const txRes = await client.query(
        'SELECT id FROM transactions WHERE import_id = $1', [id]
      );
      const txIds = txRes.rows.map((r: { id: string }) => r.id);

      if (txIds.length > 0) {
        await client.query(
          `DELETE FROM fifo_lot_consumptions
           WHERE consuming_transaction_id = ANY($1::uuid[])
              OR lot_id IN (
                SELECT id FROM fifo_lots WHERE open_transaction_id = ANY($1::uuid[])
              )`,
          [txIds]
        );
        await client.query(
          'DELETE FROM fifo_lots WHERE open_transaction_id = ANY($1::uuid[])',
          [txIds]
        );
      }

      await client.query('DELETE FROM raw_transactions WHERE import_id = $1', [id]);
      await client.query('DELETE FROM transactions WHERE import_id = $1', [id]);
      await client.query('DELETE FROM csv_imports WHERE id = $1', [id]);
      return txIds.length > 0;
    }, async (habiaOperaciones, client) => habiaOperaciones
      && (await client.query('SELECT EXISTS (SELECT 1 FROM transactions) AS hay')).rows[0].hay === true);
  } catch (err) {
    if (!(err instanceof RecalculoFallido)) throw err;
    registrarFalloFifo('DELETE /api/imports/:id', err);
    res.json({ success: false, fifoError: 'La importación no se ha deshecho porque el FIFO no se pudo recalcular. Inténtalo de nuevo o ejecuta el FIFO en Ajustes, Datos, Mantenimiento.' });
    return;
  }

  res.json({ success: true });
});

export default router;
