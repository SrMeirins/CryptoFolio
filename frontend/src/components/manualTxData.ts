import type { Transaction } from '../api/portfolio'
import { OP_META } from '../constants/operations'

/**
 * Neto a enviar (#378): si se edita sin cambiar la cantidad, se conserva el
 * neto guardado (en una importada puede ser menor que la cantidad, con la
 * comisión descontada); si no, el neto es la cantidad, como al crear.
 */
export function amountNetFor(amount: unknown, original?: Pick<Transaction, 'amount' | 'amount_net'>): unknown {
  if (amount == null || amount === '') return null
  if (original && original.amount != null && Number(amount) === Number(original.amount)) return original.amount_net
  return amount
}

/**
 * Formulario con el que se edita cada tipo (#394). BUY y SELL llegan del CSV
 * de Binance y no tienen formulario propio: se editan con el equivalente del
 * catálogo según la contrapartida (EUR o sin ella con el de EUR; cualquier
 * otro activo con el de cripto, que muestra qué activo es).
 */
export function editFormType(tx: Pick<Transaction, 'operation_type' | 'cost_asset'>): string {
  const fiat = !tx.cost_asset || tx.cost_asset.toUpperCase() === 'EUR'
  if (tx.operation_type === 'BUY')  return fiat ? 'BUY_FIAT' : 'BUY_CRYPTO'
  if (tx.operation_type === 'SELL') return fiat ? 'SELL_FIAT' : 'SELL_CRYPTO'
  return tx.operation_type
}

/**
 * Tipo a guardar (#394): si se mantiene el formulario equivalente, se conserva
 * el tipo original (la etiqueta venta o permuta del detalle FIFO y los
 * contadores de importación dependen de él); si se eligió otro, ese.
 */
export function savedOperationType(chosen: string, original?: Pick<Transaction, 'operation_type' | 'cost_asset'>): string {
  return original && editFormType(original) === chosen ? original.operation_type : chosen
}

function isFeeOperation(operationTypeId: string): boolean {
  return OP_META[operationTypeId]?.group === 'fee'
}

export function txToInitialValues(tx: Transaction): { operationTypeId: string; fields: Record<string, unknown> } {
  const isFeeOp = isFeeOperation(tx.operation_type)
  return {
    operationTypeId: editFormType(tx),
    fields: {
      timestamp:   tx.timestamp,
      asset:       isFeeOp ? undefined : tx.asset,
      amount:      isFeeOp ? undefined : tx.amount,
      cost_asset:  tx.cost_asset  ?? undefined,
      cost_amount: tx.cost_amount ?? undefined,
      price_eur:   tx.price_per_unit ?? undefined,
      fee_asset:   tx.fee_asset   ?? undefined,
      fee_amount:  tx.fee_amount  ?? undefined,
      from_wallet: tx.wallet_id,
      to_wallet:   tx.destination_wallet_id ?? undefined,
      notes:       tx.notes ?? undefined,
      tx_hash:     tx.tx_hash ?? undefined,
    },
  }
}

export function buildTxData(result: { operationTypeId: string; fields: Record<string, unknown> }, original?: Transaction): Record<string, unknown> {
  const op = savedOperationType(result.operationTypeId, original)
  const isFeeOp = isFeeOperation(op)

  const asset  = isFeeOp ? result.fields.fee_asset  : result.fields.asset
  const amount = isFeeOp ? result.fields.fee_amount : result.fields.amount

  return {
    operationType:        op,
    asset:                asset  ?? null,
    amount:               amount ?? null,
    amountNet:            isFeeOp ? (amount ?? null) : amountNetFor(amount, original),
    costAsset:            result.fields.cost_asset  ?? null,
    costAmount:           result.fields.cost_amount ?? null,
    pricePerUnit:         result.fields.price_eur   ?? null,
    feeAsset:             result.fields.fee_asset   ?? null,
    feeAmount:            result.fields.fee_amount  ?? null,
    wallet_id:            result.fields.from_wallet ?? null,
    destinationWalletId:  result.fields.to_wallet   ?? null,
    timestamp:            result.fields.timestamp,
    notes:                result.fields.notes ?? null,
    // Sin campo de hash, o sin tocarlo al editar, no se envía: se conserva el que tenía.
    txHash:               result.fields.tx_hash === undefined || (original && (result.fields.tx_hash || null) === (original.tx_hash ?? null)) ? undefined : (result.fields.tx_hash || null),
  }
}

/** Pérdida de la pantalla final con un solo signo: el motor la guarda en negativo y alguna vez en positivo (#551). */
export function textoPerdida(totalLossEur: number, formato: (v: number) => string): string {
  return formato(-Math.abs(totalLossEur))
}
