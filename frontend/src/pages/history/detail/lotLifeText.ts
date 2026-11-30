import type { LotUse } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'
import { fmtDate } from '../helpers'

// Textos de la vida del lote (#556). Funciones puras.

/**
 * Título del lote: la fecha de adquisición y la operación que lo abrió
 * («Lote adquirido el 3 ene 2025 · Compra»), no la fecha de un traspaso:
 * un traslado conserva la fecha de la compra.
 */
export function lotLifeTitle(acquiredAt: string, originOp: string | null): string {
  const date = fmtDate(acquiredAt).date
  return originOp ? `Lote adquirido el ${date} · ${opMetaOf({ operation_type: originOp }).label}` : `Lote adquirido el ${date}`
}

/**
 * Línea plegable de las comisiones de red pagadas con un lote: cuántas, cuánto
 * y su resultado, y qué wallet las pagó. Con el FIFO global (#476), un envío
 * desde una wallet puede pagar su comisión con un lote más antiguo de otra.
 */
export function feeGroupText(fees: readonly LotUse[], lotWallet: string, asset: string): { summary: string; help: string; result: number } | null {
  if (fees.length === 0) return null
  const quantity = fees.reduce((s, u) => s + (u.quantity ?? 0), 0)
  const result = fees.reduce((s, u) => s + (u.gain_loss_eur ?? 0), 0)
  const n = fees.length
  const summary = `${n} ${n === 1 ? 'comisión de red' : 'comisiones de red'} · ${formatAmount(quantity, 8)} ${asset}`
  const senders = [...new Set(fees.map(u => u.tx_wallet_name).filter((w): w is string => !!w && w !== lotWallet))]
  const help = senders.length > 0
    ? `Las pagó este lote, que estaba en ${lotWallet}, aunque ${n === 1 ? 'el envío salió' : 'los envíos salieron'} de ${senders.join(', ')}: el FIFO global entrega primero las unidades más antiguas del activo, estén en la wallet que estén. Cada comisión es una transmisión con su ganancia o pérdida.`
    : `Las pagó este lote, en ${lotWallet}: cada envío entrega unidades para pagar la red. Cada comisión es una transmisión con su ganancia o pérdida.`
  return { summary, help, result }
}
