import type { FiscalBreakdownRow } from '../../../api/portfolio'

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

/** El desglose cuadra con el resultado al céntimo (tolerancia de redondeo de coma flotante). */
export function breakdownMatches(t: FiscalTotals): boolean {
  return Math.abs(t.computed - t.result) < 0.005
}
