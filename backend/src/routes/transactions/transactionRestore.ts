import { Router, Request, Response } from 'express';
import { db } from '../../db/client';
import { restoreOriginal } from '../../modules/history/importEdits';
import { requestLivePriceResync } from '../../modules/prices/liveFeed';
import { marcarRecalculoPendiente } from '../../modules/fifo/recalculoPendiente';
import { responderRecalculando, sendZodError, transactionIdSchema } from './transactionsShared';

// ── POST /api/v1/transactions/:id/restaurar ───────────────────────────────
// Devuelve una importada editada a sus valores importados (#378) y recalcula
// el FIFO en segundo plano (#713). 400 con un id inválido, 404 si no existe, 409 si no está editada.

const router = Router();

router.post('/:id/restaurar', async (req: Request, res: Response) => {
  const id = transactionIdSchema.safeParse(req.params.id);
  if (!id.success) { sendZodError(res, id.error); return; }
  const result = await db.transaction(async client => {
    const r = await restoreOriginal(client, id.data);
    if (r !== 'no_encontrada' && r !== 'no_editada') await marcarRecalculoPendiente(client);
    return r;
  });
  if (result === 'no_encontrada') { res.status(404).json({ error: 'Transacción no encontrada' }); return; }
  if (result === 'no_editada') { res.status(409).json({ error: 'La transacción no tiene cambios que restaurar' }); return; }
  requestLivePriceResync();
  responderRecalculando(res, 'POST /api/v1/transactions/:id/restaurar', id.data);
});

export default router;
