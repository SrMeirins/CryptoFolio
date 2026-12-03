import {
  type TransactionFields, resolveFinalAssetAmount, resolveFinalPricePerUnit,
  resolveCostAsset, resolveFinalCostAmount,
} from './transactionsShared';

// Fila lista para insertar de una transacción manual (#551). Se resuelve en un
// paso aparte (consulta precios por red) para que la escritura real y la
// simulación del efecto fiscal inserten exactamente lo mismo.

export interface FilaManual {
  operationType: string
  timestamp: Date
  asset: string
  amount: number
  amountNet: number
  costAsset: string | null
  costAmount: number | null
  pricePerUnit: number | null
  feeAsset: string | null
  feeAmount: number | null
  walletId: string
  destinationWalletId: string | null
  notes: string | null
  /** undefined: no se envió (al editar se conserva el actual); null: se borra. */
  txHash?: string | null
}

/** `destinoId`: el destino ya resuelto (resolverDestino); sin él, el que venga en los datos. */
export async function resolverFilaManual(data: TransactionFields, walletId: string, destinoId?: string | null): Promise<FilaManual> {
  const { finalAsset, finalAmount } = resolveFinalAssetAmount(data.operationType, data.asset, data.amount, data.feeAsset, data.feeAmount);
  let pricePerUnit = await resolveFinalPricePerUnit(data.operationType, data.pricePerUnit, finalAsset, data.timestamp);
  // Sin precio de mercado, una compra o venta con EUR lo deduce del importe (#677: activo nuevo sin cotización).
  const costAsset = resolveCostAsset(data.operationType, data.costAsset);
  if (pricePerUnit === null && costAsset === 'EUR' && data.costAmount && finalAmount) pricePerUnit = data.costAmount / finalAmount;
  return {
    operationType: data.operationType,
    timestamp: new Date(data.timestamp),
    asset: (finalAsset ?? 'OTHER').toString().toUpperCase(),
    amount: finalAmount ?? 0,
    amountNet: data.amountNet ?? finalAmount ?? 0,
    costAsset,
    costAmount: resolveFinalCostAmount(data.operationType, data.costAmount, pricePerUnit, finalAmount),
    pricePerUnit,
    feeAsset: data.feeAsset ?? null,
    feeAmount: data.feeAmount ?? null,
    walletId,
    destinationWalletId: destinoId !== undefined ? destinoId : (data.destinationWalletId ?? null),
    notes: data.notes ?? null,
    txHash: data.txHash,
  };
}

/** Cliente mínimo para insertar: el `db` de la app o un cliente de transacción. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

export async function insertarFilaManual(q: Queryable, f: FilaManual): Promise<string> {
  const { rows } = await q.query(
    `INSERT INTO transactions (
       operation_type, timestamp, asset, amount, amount_net,
       cost_asset, cost_amount, price_per_unit,
       fee_asset, fee_amount,
       wallet_id, destination_wallet_id, account, notes, manually_added, tx_hash
     ) VALUES (
       $1::operation_type, $2, $3, $4, $5,
       $6, $7, $8,
       $9, $10,
       $11, $12, 'Manual', $13, true, $14
     ) RETURNING id`,
    [
      f.operationType, f.timestamp, f.asset, f.amount, f.amountNet,
      f.costAsset, f.costAmount, f.pricePerUnit,
      f.feeAsset, f.feeAmount,
      f.walletId, f.destinationWalletId, f.notes, f.txHash ?? null,
    ],
  );
  return rows[0].id as string;
}

/** Actualiza la fila `id` con los datos nuevos (la edición, simulada); devuelve el mismo id. */
export async function actualizarFilaManual(q: Queryable, id: string, f: FilaManual): Promise<string> {
  const { rows } = await q.query(
    `UPDATE transactions SET
       operation_type = $1::operation_type, timestamp = $2, asset = $3, amount = $4, amount_net = $5,
       cost_asset = $6, cost_amount = $7, price_per_unit = $8, fee_asset = $9, fee_amount = $10,
       wallet_id = $11, destination_wallet_id = $12, notes = $13,
       tx_hash = CASE WHEN $15::boolean THEN $16 ELSE tx_hash END
     WHERE id = $14 RETURNING id`,
    [f.operationType, f.timestamp, f.asset, f.amount, f.amountNet, f.costAsset, f.costAmount, f.pricePerUnit,
      f.feeAsset, f.feeAmount, f.walletId, f.destinationWalletId, f.notes, id, f.txHash !== undefined, f.txHash ?? null],
  );
  if (rows.length === 0) throw new Error('La operación que se edita no existe');
  return rows[0].id as string;
}
