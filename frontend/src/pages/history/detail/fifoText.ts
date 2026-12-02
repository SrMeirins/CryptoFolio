import type { ConsumptionRole, TransactionDetail } from '../../../api/portfolio'
import { FIAT_CURRENCIES } from '../../../constants/operations'
import { formatMoneyPrecise } from '../../../utils/format'

// Textos de la trazabilidad FIFO del detalle (#405). Funciones puras.

export const ROLE_LABELS: Record<ConsumptionRole, string> = {
  traslado: 'Traslado', comision_red: 'Comisión de red', venta: 'Venta', permuta: 'Permuta', comision: 'Pago de comisión',
  perdida: 'Pérdida', donacion: 'Donación', devolucion_margen: 'Devolución de margen', intereses_margen: 'Intereses de margen',
  reubicacion: 'Reubicación sin efecto fiscal', otro: 'Otro',
}

/** Qué pasa con el valor de un pago de comisión (#556), espejo de modules/history/consumptionRole.ts. */
export type FeePaymentEffect = 'coste' | 'obtenido'

/** Texto de cada efecto, común al detalle, a Fiscal y al PDF (#669). */
export const FEE_PAYMENT_NOTES: Record<FeePaymentEffect, string> = {
  coste: 'su valor ya se suma al coste',
  obtenido: 'se resta de lo obtenido',
}

const BUYS = new Set(['BUY', 'BUY_FIAT', 'BUY_CRYPTO'])
const SELLS = new Set(['SELL', 'SELL_FIAT', 'SELL_CRYPTO'])

/**
 * Qué pasa con el valor de una comisión pagada en otro activo (BNB) dentro de
 * una compra o una venta (#556): en una venta (también comprar fiat entregando
 * cripto) se resta de lo obtenido; en una compra, se suma al coste.
 */
export function feePaymentNote(operationType: string, asset?: string | null): string | null {
  if (SELLS.has(operationType)) return FEE_PAYMENT_NOTES.obtenido
  if (BUYS.has(operationType)) return FEE_PAYMENT_NOTES[asset && FIAT_CURRENCIES.has(asset.toUpperCase()) ? 'obtenido' : 'coste']
  return null
}

/**
 * Papel con su destino si es un traslado («Traslado a Fría») o una reubicación
 * del FIFO global (#476); `inline` lo pone en minúscula sin tocar el nombre de
 * la wallet. Un pago de comisión dice qué pasa con su valor si se conoce la
 * operación que lo consume (#556).
 */
export function roleText(role: ConsumptionRole, destination: string | null, inline = false,
  op?: { operation_type: string; asset?: string | null }): string {
  const name = inline ? ROLE_LABELS[role].charAt(0).toLowerCase() + ROLE_LABELS[role].slice(1) : ROLE_LABELS[role]
  if (role === 'reubicacion' && destination) return `${inline ? 'reubicación' : 'Reubicación'} a ${destination}, sin efecto fiscal`
  if (role === 'comision' && op) {
    const note = feePaymentNote(op.operation_type, op.asset)
    return note ? `${name}: ${note}` : name
  }
  return role === 'traslado' && destination ? `${name} a ${destination}` : name
}

/** Importe exacto en EUR (#489: la lógica vive en formatMoneyPrecise, común a toda la app). */
export function preciseEur(v: number): string {
  return formatMoneyPrecise(v, 'EUR')
}

/** G/P con signo explícito. */
export function signedEur(v: number | null): string {
  if (v === null) return '—'
  return `${v > 0 ? '+' : ''}${preciseEur(v)}`
}

/** Fracción consumida de un lote (0 a 1). */
export function usedFraction(original: number | null, remaining: number | null): number {
  if (!original || original <= 0) return 0
  return Math.min(1, Math.max(0, 1 - (remaining ?? 0) / original))
}

const ARTICLE: Partial<Record<ConsumptionRole, string>> = { intereses_margen: 'los', otro: 'lo', comision: 'el' }
const withArticle = (r: ConsumptionRole) => `${ARTICLE[r] ?? 'la'} ${ROLE_LABELS[r].toLowerCase()}`

/**
 * Qué causa el efecto fiscal, para el rótulo de los totales: «solo la comisión
 * de red» si además hay consumos sin efecto (un traslado); si no, los papeles
 * («la venta»). null si nada tiene efecto fiscal.
 */
export function fiscalCause(consumed: TransactionDetail['fifo']['consumed']): string | null {
  const roles = [...new Set(consumed.filter(c => c.fiscal_event_type !== 'NONE').map(c => c.role))]
  if (roles.length === 0) return null
  const text = roles.map(withArticle).join(' y ')
  return consumed.some(c => c.fiscal_event_type === 'NONE') ? `solo ${text}` : text
}
