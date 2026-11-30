import type { FiscalBreakdownRow, Transaction } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'

// Cálculo fiscal desglosado del detalle (#556): suma los consumos con efecto
// fiscal de la operación. Las cifras vienen del backend con la lógica de
// Fiscal; aquí solo se agregan y se comprueba que cuadran.

export interface FiscalTotals {
  transmission: number
  transmissionFees: number
  acquisition: number
  acquisitionFees: number
  /** Resultado del FIFO: el que cuenta en Fiscal. */
  result: number
  /** Transmisión menos gastos menos adquisición menos gastos: debe dar el resultado. */
  computed: number
}

export function fiscalTotals(rows: readonly FiscalBreakdownRow[]): FiscalTotals | null {
  if (rows.length === 0) return null
  const sum = (f: (r: FiscalBreakdownRow) => number) => rows.reduce((s, r) => s + f(r), 0)
  const t = {
    transmission: sum(r => r.transmission_eur),
    transmissionFees: sum(r => r.transmission_fees_eur),
    acquisition: sum(r => r.acquisition_eur),
    acquisitionFees: sum(r => r.acquisition_fees_eur),
    result: sum(r => r.gain_loss_eur),
  }
  return { ...t, computed: t.transmission - t.transmissionFees - t.acquisition - t.acquisitionFees }
}

/**
 * El desglose cuadra al céntimo con el resultado de la operación según el FIFO
 * (`fifo.totals.gain_loss_eur`), que es una fuente distinta de las filas.
 */
export function breakdownMatches(t: FiscalTotals, fifoResult: number): boolean {
  return Math.abs(t.computed - fifoResult) < 0.005
}

/** Filas agrupadas por activo transmitido: una comisión en BNB es su propia transmisión. */
export function byAssetGroups(rows: readonly FiscalBreakdownRow[]): { asset: string; rows: FiscalBreakdownRow[] }[] {
  const m = new Map<string, FiscalBreakdownRow[]>()
  for (const r of rows) m.set(r.asset, [...(m.get(r.asset) ?? []), r])
  return [...m].map(([asset, rs]) => ({ asset, rows: rs }))
}

/** Activo que entrega la operación: el de la fila en una venta, el de coste en una compra. */
export function transmittedAsset(tx: { operation_type: string; asset: string; cost_asset: string | null }): string {
  return ['BUY', 'BUY_FIAT', 'BUY_CRYPTO'].includes(tx.operation_type) && tx.cost_asset ? tx.cost_asset : tx.asset
}

const cents = (v: number) => Math.round(v * 100)

/**
 * Cada línea se muestra redondeada al céntimo: su suma puede diferir en un
 * céntimo del resultado, que se calcula sin redondear. true si pasa.
 */
export function roundingDiffers(t: FiscalTotals): boolean {
  return cents(t.transmission) - cents(t.transmissionFees) - cents(t.acquisition) - cents(t.acquisitionFees) !== cents(t.result)
}

const MOVES = new Set(['WITHDRAW', 'TRANSFER_INTERNAL'])

/** Título del bloque del cálculo fiscal: qué transmite ese activo en esta operación. */
export function blockTitle(tx: Pick<Transaction, 'operation_type' | 'asset' | 'cost_asset'>, asset: string): string {
  if (asset !== transmittedAsset(tx)) return `Pago de comisión en ${asset}`
  if (MOVES.has(tx.operation_type)) return `Comisión de red en ${asset}`
  return `${opMetaOf(tx).label} de ${asset}`
}
