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
 * y su resultado, y qué wallet las pagó. Con el FIFO global (#476), un envío
 * desde una wallet puede pagar su comisión con un lote más antiguo de otra.
 */
export function feeGroupText(fees: readonly Pick<LogicalLotUse, 'quantity' | 'gain_loss_eur' | 'tx_wallet_name'>[],
  lotWallets: readonly string[], asset: string): { summary: string; help: string; result: number } | null {
  if (fees.length === 0) return null
  const quantity = fees.reduce((s, u) => s + (u.quantity ?? 0), 0)
  const result = fees.reduce((s, u) => s + (u.gain_loss_eur ?? 0), 0)
  const n = fees.length
  const summary = `${n} ${n === 1 ? 'comisión de red' : 'comisiones de red'} · ${formatAmount(quantity, 8)} ${asset}`
  const senders = [...new Set(fees.map(u => u.tx_wallet_name).filter((w): w is string => !!w && !lotWallets.includes(w)))]
  const where = lotWallets.join(', ')
  const help = senders.length > 0
    ? `Las pagó este lote, que estaba en ${where}, aunque ${n === 1 ? 'el envío salió' : 'los envíos salieron'} de ${senders.join(', ')}: el FIFO global entrega primero las unidades más antiguas del activo, estén en la wallet que estén. Cada comisión es una transmisión con su ganancia o pérdida.`
    : `Las pagó este lote, en ${where}: cada envío entrega unidades para pagar la red. Cada comisión es una transmisión con su ganancia o pérdida.`
  return { summary, help, result }
}
