import type { Transaction } from '../api/portfolio'
import { EXTERNAL_WALLET_NAME, OP_META } from '../constants/operations'

/** Destino «Wallet externa» en el selector (#676): el servidor lo traduce a la wallet de sistema. */
export const DESTINO_EXTERNO = '__externa__'

/** Formularios que se guardan con otro tipo (#676), como en el catálogo (`savedAs`). */
const GUARDADO_COMO: Record<string, string> = { TRANSFER: 'WITHDRAW' }

/** Tipos de solo EUR: la cantidad es el importe en euros y el activo, EUR (como los importadores). */
const SOLO_EUR = new Set(['DEPOSIT_FIAT', 'WITHDRAW_FIAT'])

/** Activo elegido en el catálogo de CoinGecko (#677), guardado junto a los campos hasta confirmar. */
export interface ActivoDelCatalogo { id: string; symbol: string; name: string }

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
export function editFormType(tx: Pick<Transaction, 'operation_type' | 'cost_asset'> & Partial<Pick<Transaction, 'destination_wallet_id' | 'destination_wallet_name'>>): string {
  const fiat = !tx.cost_asset || tx.cost_asset.toUpperCase() === 'EUR'
  if (tx.operation_type === 'BUY')  return fiat ? 'BUY_FIAT' : 'BUY_CRYPTO'
  if (tx.operation_type === 'SELL') return fiat ? 'SELL_FIAT' : 'SELL_CRYPTO'
  // Retiro a una wallet propia registrada: es un traspaso (#488, #676).
  if (tx.operation_type === 'WITHDRAW' && tx.destination_wallet_id && tx.destination_wallet_name !== EXTERNAL_WALLET_NAME) return 'TRANSFER'
  return tx.operation_type
}

/**
 * Tipo a guardar (#394): si se mantiene el formulario equivalente, se conserva
 * el tipo original (la etiqueta venta o permuta del detalle FIFO y los
 * contadores de importación dependen de él); si se eligió otro, ese.
 */
export function savedOperationType(chosen: string, original?: Pick<Transaction, 'operation_type' | 'cost_asset'> & Partial<Pick<Transaction, 'destination_wallet_id' | 'destination_wallet_name'>>): string {
  return original && editFormType(original) === chosen ? original.operation_type : (GUARDADO_COMO[chosen] ?? chosen)
}

function isFeeOperation(operationTypeId: string): boolean {
  return OP_META[operationTypeId]?.group === 'fee'
}

/** Cantidad de la API («123.000000000000000000») como número para el campo; sin valor, undefined (#551). */
function numero(v: string | number | null | undefined): number | undefined {
  if (v === null || v === undefined || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

export function txToInitialValues(tx: Transaction): { operationTypeId: string; fields: Record<string, unknown> } {
  const isFeeOp = isFeeOperation(tx.operation_type)
  return {
    operationTypeId: editFormType(tx),
    fields: {
      timestamp:   tx.timestamp,
      asset:       isFeeOp ? undefined : tx.asset,
      amount:      isFeeOp ? undefined : numero(tx.amount),
      cost_asset:  tx.cost_asset  ?? undefined,
      cost_amount: numero(tx.cost_amount),
      price_eur:   numero(tx.price_per_unit),
      fee_asset:   tx.fee_asset   ?? undefined,
      fee_amount:  numero(tx.fee_amount),
      from_wallet: tx.wallet_id,
      to_wallet:   tx.destination_wallet_name === EXTERNAL_WALLET_NAME ? DESTINO_EXTERNO : (tx.destination_wallet_id ?? undefined),
      notes:       tx.notes ?? undefined,
      tx_hash:     tx.tx_hash ?? undefined,
      ...(tx.operation_type === 'LOST' ? { perdida_justificada: tx.perdida_justificada === true } : {}),
    },
  }
}

export function buildTxData(result: { operationTypeId: string; fields: Record<string, unknown> }, original?: Transaction): Record<string, unknown> {
  const op = savedOperationType(result.operationTypeId, original)
  const isFeeOp = isFeeOperation(op)
  const f = result.fields

  const asset  = isFeeOp ? f.fee_asset  : (f.asset ?? (SOLO_EUR.has(op) ? 'EUR' : undefined))
  const amount = isFeeOp ? f.fee_amount : f.amount
  // En traspasos y retiradas la comisión de red va en el mismo activo (#676), como en los importadores.
  const conComision = f.fee_amount !== undefined && f.fee_amount !== '' && f.fee_amount !== null
  // El motor solo consume la comisión de un retiro si va en el mismo activo: se fuerza, también al editar.
  const feeAsset = op === 'WITHDRAW' && conComision ? asset : f.fee_asset
  const externo = f.to_wallet === DESTINO_EXTERNO
  const catalogo = f.activo_catalogo as ActivoDelCatalogo | undefined

  return {
    operationType:        op,
    asset:                asset  ?? null,
    amount:               amount ?? null,
    amountNet:            isFeeOp ? (amount ?? null) : amountNetFor(amount, original),
    costAsset:            f.cost_asset  ?? null,
    costAmount:           f.cost_amount ?? null,
    // Vacío es «sin precio», no 0: en un rendimiento, 0 es un precio real (#707).
    pricePerUnit:         f.price_eur === '' ? null : (f.price_eur ?? null),
    feeAsset:             conComision || isFeeOp ? (feeAsset ?? null) : (f.fee_asset ?? null),
    feeAmount:            conComision ? f.fee_amount : null,
    wallet_id:            f.from_wallet ?? null,
    destinationWalletId:  externo ? null : (f.to_wallet ?? null),
    ...(externo ? { destinoExterno: true } : {}),
    // Activo nuevo del catálogo (#677): solo si sigue siendo el elegido.
    ...(catalogo && typeof asset === 'string' && catalogo.symbol === asset.toUpperCase() ? { activoCatalogo: { id: catalogo.id, name: catalogo.name } } : {}),
    timestamp:            f.timestamp,
    notes:                f.notes ?? null,
    // «Pérdida justificada» (#708), solo en una pérdida.
    ...(op === 'LOST' && typeof f.perdida_justificada === 'boolean' ? { perdidaJustificada: f.perdida_justificada } : {}),
    // Sin campo de hash, o sin tocarlo al editar, no se envía: se conserva el que tenía.
    txHash:               f.tx_hash === undefined || (original && (f.tx_hash || null) === (original.tx_hash ?? null)) ? undefined : (f.tx_hash || null),
  }
}

/**
 * Campos que se envían para un tipo (#676): fuera los que el formulario no pide
 * y quedaban de otro tipo elegido antes. Al editar solo se quita el destino: el
 * resto puede venir del importador y se conserva aunque el formulario no lo muestre.
 */
export function camposDelTipo(tipo: { fields: readonly { name: string }[] }, campos: Record<string, unknown>, editando = false): Record<string, unknown> {
  const pide = new Set(tipo.fields.map(f => f.name))
  const candidatos = editando ? ['to_wallet'] : ['to_wallet', 'fee_amount', 'fee_asset', 'cost_asset', 'cost_amount', 'price_eur']
  const fuera = candidatos.filter(n => !pide.has(n) && campos[n] !== undefined)
  if (fuera.length === 0) return campos
  const r = { ...campos }
  for (const n of fuera) delete r[n]
  return r
}

/** Pérdida de la pantalla final con un solo signo: el motor la guarda en negativo y alguna vez en positivo (#551). */
export function textoPerdida(totalLossEur: number, formato: (v: number) => string): string {
  return formato(-Math.abs(totalLossEur))
}

/** Rentas en especie (#707): su precio vive en la transacción y Fiscal lo lee de ahí. */
export const RENTAS_ESPECIE: ReadonlySet<string> = new Set(['STAKING_REWARD', 'LENDING_INTEREST', 'LENDING_INTEREST_LOCKED', 'MINING_REWARD', 'CASHBACK', 'AIRDROP'])

/**
 * Al editar un rendimiento (#707, decisión B): si se cambia la fecha (día UTC)
 * o el activo y el precio sigue siendo el guardado, ese precio era de la fecha
 * o del activo anteriores. Devuelve qué cambió, o null si no aplica. El
 * formulario lo avisa y ofrece el precio de mercado; no lo cambia solo.
 */
export function precioDesfasado(
  original: Pick<Transaction, 'operation_type' | 'timestamp' | 'asset' | 'price_per_unit'> | undefined,
  campos: { timestamp?: unknown; asset?: unknown; price_eur?: unknown },
): { fecha: boolean; activo: boolean } | null {
  if (!original || !RENTAS_ESPECIE.has(original.operation_type) || original.price_per_unit == null) return null
  const guardado = Number(original.price_per_unit)
  if (campos.price_eur === undefined || campos.price_eur === '' || Number(campos.price_eur) !== guardado) return null
  const dia = (t: unknown) => (typeof t === 'string' && t ? new Date(t).toISOString().slice(0, 10) : '')
  const fecha = !!dia(campos.timestamp) && dia(campos.timestamp) !== dia(original.timestamp)
  const activo = typeof campos.asset === 'string' && !!campos.asset && campos.asset.toUpperCase() !== original.asset.toUpperCase()
  return fecha || activo ? { fecha, activo } : null
}
