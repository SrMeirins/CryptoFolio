import { Router, Request, Response } from 'express';
import { db } from '../../db/client';
import {
  transactionFieldsSchema, transactionUpdateSchema, sendZodError,
  isFeeOperation, resolveFinalAssetAmount, resolveFinalPricePerUnit,
  resolveCostAsset, resolveFinalCostAmount, respondWithFifoRecalc, transactionIdSchema,
  assetExistsInPortfolio, requiresExistingAsset, resolverDestino,
} from './transactionsShared';
import { registrarActivoDelCatalogo, ActivoEnConflicto } from '../../modules/prices/catalogoCoinGecko';
import { resolverFilaManual, insertarFilaManual } from './transactionsInsert';
import { updateTrackingOriginal } from '../../modules/history/importEdits';
import { requestLivePriceResync } from '../../modules/prices/liveFeed';

const router = Router();

/** Registra el activo del catálogo (#677); con un símbolo ya ocupado por otro activo, 409 y false. */
async function registrarActivoOConflicto(res: Response, symbol: string, activo: { id: string; name: string }): Promise<boolean> {
  try {
    await registrarActivoDelCatalogo(symbol, activo);
    return true;
  } catch (e) {
    if (!(e instanceof ActivoEnConflicto)) throw e;
    res.status(409).json({ error: `${e.message}. Elígelo de tu lista o cambia su id de CoinGecko en Ajustes, Activos.` });
    return false;
  }
}

// ── POST /api/transactions/manual ─────────────────────────────────────────
router.post('/manual', async (req: Request, res: Response) => {
  const validation = transactionFieldsSchema.safeParse(req.body);
  if (!validation.success) {
    sendZodError(res, validation.error);
    return;
  }
  const {
    operationType, asset, amount,
    feeAsset, feeAmount,
    wallet_id, timestamp,
  } = validation.data;

  const isFeeOp   = isFeeOperation(operationType);
  const isIgnored = operationType === 'IGNORED';

  const { finalAsset, finalAmount } = resolveFinalAssetAmount(operationType, asset, amount, feeAsset, feeAmount);

  if (!operationType || !timestamp) {
    res.status(400).json({ error: 'operationType y timestamp son requeridos' });
    return;
  }
  if (!isIgnored && !isFeeOp && (!finalAsset || !finalAmount)) {
    res.status(400).json({ error: 'asset y amount son requeridos para este tipo de operación' });
    return;
  }
  if (isFeeOp && !finalAsset) {
    res.status(400).json({ error: 'fee_asset es requerido para operaciones de fee' });
    return;
  }

  if (finalAsset && requiresExistingAsset(operationType) && !(await assetExistsInPortfolio(db, finalAsset))) {
    res.status(400).json({ error: `El activo ${finalAsset.toUpperCase()} no existe en tu cartera` });
    return;
  }

  // Resolver wallet_id
  let resolvedWalletId = wallet_id;
  if (!resolvedWalletId) {
    if (isIgnored) {
      const fallback = await db.query('SELECT id FROM wallets WHERE is_system = TRUE LIMIT 1');
      resolvedWalletId = fallback.rows[0]?.id;
    }
    if (!resolvedWalletId) {
      res.status(400).json({ error: 'wallet_id es requerido' });
      return;
    }
  } else {
    const walletCheck = await db.query('SELECT id FROM wallets WHERE id = $1', [resolvedWalletId]);
    if (walletCheck.rows.length === 0) {
      res.status(400).json({ error: 'wallet_id no existe' });
      return;
    }
  }

  // Destino (#676): obligatorio en transferencias y retiradas, existente y distinto del origen.
  const destino = await resolverDestino(db, validation.data, resolvedWalletId, true);
  if ('error' in destino) {
    res.status(400).json({ error: destino.error });
    return;
  }

  // Activo nuevo del catálogo (#677): se registra con su id antes de buscar su precio.
  if (validation.data.activoCatalogo && finalAsset && !(await registrarActivoOConflicto(res, finalAsset, validation.data.activoCatalogo))) return;

  const fila = await resolverFilaManual(validation.data, resolvedWalletId, destino.id);
  await insertarFilaManual(db, fila);

  // Un activo nuevo dado de alta por la transacción debe entrar en el feed en vivo (#149)
  requestLivePriceResync();

  // Recalcular FIFO de forma síncrona → devolvemos resultado al cliente
  await respondWithFifoRecalc(res, 'POST /api/transactions/manual');
});

// ── PUT /api/transactions/:id (editar una transacción) ────────────────────
// Una importada guarda su original en la primera edición (#378).
router.put('/:id', async (req: Request, res: Response) => {
  const idCheck = transactionIdSchema.safeParse(req.params.id);
  if (!idCheck.success) { sendZodError(res, idCheck.error); return; }
  const id = idCheck.data;

  const validation = transactionUpdateSchema.safeParse(req.body);
  if (!validation.success) {
    sendZodError(res, validation.error);
    return;
  }
  const {
    operationType, asset, amount, amountNet,
    costAsset, costAmount, pricePerUnit,
    feeAsset, feeAmount,
    wallet_id, timestamp, notes, txHash,
  } = validation.data;

  const tx = await db.query('SELECT id FROM transactions WHERE id = $1', [id]);
  if (tx.rows.length === 0) {
    res.status(404).json({ error: 'Transacción no encontrada' });
    return;
  }

  const isFeeOp    = isFeeOperation(operationType);
  const isIgnored  = operationType === 'IGNORED';
  const isFiatOnly = operationType === 'DEPOSIT_FIAT' || operationType === 'WITHDRAW_FIAT';

  const { finalAsset, finalAmount } = resolveFinalAssetAmount(operationType, asset, amount, feeAsset, feeAmount);

  if (!timestamp || !wallet_id) {
    res.status(400).json({ error: 'Faltan campos requeridos' });
    return;
  }
  if (!isFiatOnly && !isIgnored && !isFeeOp && (!finalAsset || !finalAmount)) {
    res.status(400).json({ error: 'asset y amount son requeridos para este tipo de operación' });
    return;
  }
  if (isFeeOp && !finalAsset) {
    res.status(400).json({ error: 'fee_asset es requerido para operaciones de fee' });
    return;
  }

  if (finalAsset && requiresExistingAsset(operationType) && !(await assetExistsInPortfolio(db, finalAsset))) {
    res.status(400).json({ error: `El activo ${finalAsset.toUpperCase()} no existe en tu cartera` });
    return;
  }

  const destino = await resolverDestino(db, validation.data, wallet_id, false);
  if ('error' in destino) {
    res.status(400).json({ error: destino.error });
    return;
  }
  if (validation.data.activoCatalogo && finalAsset && !(await registrarActivoOConflicto(res, finalAsset, validation.data.activoCatalogo))) return;

  const finalPricePerUnit = await resolveFinalPricePerUnit(operationType, pricePerUnit, finalAsset, timestamp);
  const resolvedCostAsset = resolveCostAsset(operationType, costAsset);
  const finalCostAmount   = resolveFinalCostAmount(operationType, costAmount, finalPricePerUnit, finalAmount);

  // Si el tipo editado ya no es WITHDRAW, o ya tiene destino, deja de estar pendiente
  const shouldClearPending = operationType !== 'WITHDRAW' || !!destino.id;

  const found = await db.transaction(client => updateTrackingOriginal(client, id, async () => {
    await client.query(
      `UPDATE transactions SET
         operation_type        = $1::operation_type,
         timestamp             = $2,
         asset                 = $3,
         amount                = $4,
         amount_net            = $5,
         cost_asset            = $6,
         cost_amount           = $7,
         price_per_unit        = $8,
         fee_asset             = $9,
         fee_amount            = $10,
         wallet_id             = $11,
         destination_wallet_id = $12,
         destination_pending   = CASE WHEN $15 THEN FALSE ELSE destination_pending END,
         notes                 = $13,
         tx_hash               = CASE WHEN $16::boolean THEN $17 ELSE tx_hash END,
         updated_at            = NOW()
       WHERE id = $14`,
      [
        operationType, new Date(timestamp),
        finalAsset ? finalAsset.toUpperCase() : null,
        finalAmount ?? null,
        finalAmount ? (amountNet ?? finalAmount) : null,
        resolvedCostAsset, finalCostAmount, finalPricePerUnit,
        feeAsset  ?? null,
        feeAmount ?? null,
        wallet_id,
        destino.id,
        notes ?? null,
        id,
        shouldClearPending,
        txHash !== undefined, txHash ?? null,
      ]
    );
  }));
  if (!found) { res.status(404).json({ error: 'Transacción no encontrada' }); return; }

  requestLivePriceResync();
  await respondWithFifoRecalc(res, 'PUT /api/transactions/:id');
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

  await db.transaction(async (client) => {
    await client.query(
      `DELETE FROM fifo_lot_consumptions
       WHERE consuming_transaction_id = $1
          OR lot_id IN (SELECT id FROM fifo_lots WHERE open_transaction_id = $1)`,
      [id]
    );
    await client.query('DELETE FROM fifo_lots WHERE open_transaction_id = $1', [id]);
    await client.query('DELETE FROM transactions WHERE id = $1', [id]);
  });

  await respondWithFifoRecalc(res, 'DELETE /api/transactions/:id');
});

export default router;
