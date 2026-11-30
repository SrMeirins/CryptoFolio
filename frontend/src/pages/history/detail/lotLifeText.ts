import type { LogicalLot, LogicalLotUse } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'
import { fmtDate } from '../helpers'

// Textos de la vida del lote (#556): un lote lógico por compra original.
// Funciones puras.

/**
 * Título del lote: la fecha de adquisición y la operación que lo abrió
 * («Lote adquirido el 3 ene 2025 · Compra»), no la fecha de un traspaso:
 * un traslado conserva la fecha de la compra.
 */
export function lotLifeTitle(acquiredAt: string, originOp: string | null): string {
  const date = fmtDate(acquiredAt).date
  return originOp ? `Lote adquirido el ${date} · ${opMetaOf({ operation_type: originOp }).label}` : `Lote adquirido el ${date}`
}

/** Dónde siguen las unidades sin usar: «98 en B, 2 en A»; null si no queda nada. */
export function whereText(lot: Pick<LogicalLot, 'remaining_by_wallet'>): string | null {
  if (lot.remaining_by_wallet.length === 0) return null
  return lot.remaining_by_wallet.map(w => `${formatAmount(w.quantity, 8)} en ${w.wallet_name}`).join(', ')
}

/** Fracción usada (0 a 1): solo usos de verdad, nunca traspasos ni reubicaciones. */
export function usedShare(lot: Pick<LogicalLot, 'quantity' | 'used'>): number {
  return lot.quantity > 0 ? Math.min(1, Math.max(0, lot.used / lot.quantity)) : 0
}

/** «Sin usar 100 de 100», «Usado por completo». */
export function usageText(lot: Pick<LogicalLot, 'quantity' | 'remaining' | 'used'>): string {
  if (lot.remaining <= 1e-12) return 'Usado por completo'
  return `Sin usar ${formatAmount(lot.remaining, 8)} de ${formatAmount(lot.quantity, 8)}`
}

/** «0 % usado», «< 1 % usado», «40 % usado». */
export function usedPercentText(lot: Pick<LogicalLot, 'quantity' | 'used'>): string {
  const u = usedShare(lot)
  return `${u > 0 && u < 0.01 ? '< 1' : Math.round(u * 100)} % usado`
}

/**
 * Línea plegable de las comisiones de red pagadas con un lote: cuántas, cuánto
 * y su resultado. Las que van con «Sumar al coste» (#532) no tienen efecto
 * fiscal: su coste pasa a lo que llega. Si algún envío salió de una wallet por
 * la que el lote nunca pasó, la pagó por el FIFO global (#476).
 */
export function feeGroupText(fees: readonly Pick<LogicalLotUse, 'quantity' | 'gain_loss_eur' | 'tx_wallet_name' | 'fiscal_event_type'>[],
  lotWallets: readonly string[], asset: string): { summary: string; help: string; result: number | null } | null {
  if (fees.length === 0) return null
  const n = fees.length
  const quantity = fees.reduce((s, u) => s + (u.quantity ?? 0), 0)
  const taxed = fees.filter(u => u.fiscal_event_type !== 'NONE')
  const toCost = n - taxed.length
  const result = taxed.length ? taxed.reduce((s, u) => s + (u.gain_loss_eur ?? 0), 0) : null
  const summary = `${n} ${n === 1 ? 'comisión de red' : 'comisiones de red'} · ${formatAmount(quantity, 8)} ${asset}`
  const senders = [...new Set(fees.map(u => u.tx_wallet_name).filter((w): w is string => !!w && !lotWallets.includes(w)))]
  const who = n === 1 ? 'La pagó este lote' : 'Las pagó este lote'
  const parts = [senders.length > 0
    ? `${who} aunque ${n === 1 ? 'el envío salió' : 'los envíos salieron'} de ${senders.join(', ')}: el FIFO global entrega primero las unidades más antiguas del activo, estén en la wallet que estén.`
    : `${who}: ${n === 1 ? 'el envío entregó' : 'cada envío entregó'} unidades para pagar la red.`]
  if (taxed.length > 0) parts.push(taxed.length === 1 && toCost === 0 ? 'Es una transmisión con su ganancia o pérdida.' : `${taxed.length === n ? 'Cada una' : `${taxed.length} de ellas`} es una transmisión con su ganancia o pérdida.`)
  if (toCost > 0) parts.push(`${toCost === n ? (n === 1 ? 'Va' : 'Van') : `${toCost} ${toCost === 1 ? 'va' : 'van'}`} con «Sumar al coste»: sin efecto fiscal, su coste pasa a lo que llega.`)
  return { summary, help: parts.join(' '), result }
}

/** Línea del recorrido: los pasos y los usos de una misma operación, para que salga una sola vez. */
export interface RouteLine<S, U> { steps: S[]; uses: U[] }

/**
 * Reparte las líneas del lote: cada operación una sola vez (#556). Los pasos
 * de una misma operación (un traspaso que además reasigna) van en una línea; si
 * esa operación también usa el lote (la comisión de red de un traspaso, una
 * venta que reasigna), sus usos van en esa misma línea del recorrido.
 */
export function splitLotLines<S extends { transaction_id: string; kind: string }, U extends { transaction_id: string }>(
  route: readonly S[], uses: readonly U[]): { route: RouteLine<S, U>[]; uses: U[] } {
  const lines: RouteLine<S, U>[] = []
  const byTx = new Map<string, RouteLine<S, U>>()
  for (const step of route) {
    const prev = byTx.get(step.transaction_id)
    if (prev) { prev.steps.push(step); continue }
    const line: RouteLine<S, U> = { steps: [step], uses: [] }
    lines.push(line)
    byTx.set(step.transaction_id, line)
  }
  const rest: U[] = []
  for (const u of uses) {
    const line = byTx.get(u.transaction_id)
    // La operación que abre el lote no lo usa; si aparece, se queda en usos.
    if (line && line.steps[0].kind !== 'origen') line.uses.push(u)
    else rest.push(u)
  }
  return { route: lines, uses: rest }
}
