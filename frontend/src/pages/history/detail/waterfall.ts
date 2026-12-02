import type { FiscalTotals } from './fiscalBreakdownModel'

// Cascada del cálculo fiscal (#556): el valor de transmisión y lo que se le
// resta hasta llegar al resultado, como barras sobre una misma escala. Una
// pérdida baja de cero: la escala va del resultado al valor de transmisión.
// Función pura; las posiciones van en porcentaje del ancho.

export interface WaterfallBar {
  key: 'transmision' | 'gastos_transmision' | 'adquisicion' | 'gastos_adquisicion'
  label: string
  amount: number
  /** Se resta del anterior. */
  minus: boolean
  left: number
  width: number
}

export interface Waterfall { bars: WaterfallBar[]; result: { amount: number; left: number; width: number } }

export function waterfall(t: Pick<FiscalTotals, 'transmission' | 'transmissionFees' | 'acquisition' | 'acquisitionFees' | 'result'>): Waterfall {
  const steps: Omit<WaterfallBar, 'left' | 'width'>[] = [
    { key: 'gastos_transmision', label: 'Gastos de transmisión', amount: t.transmissionFees, minus: true },
    { key: 'adquisicion', label: 'Valor de adquisición', amount: t.acquisition, minus: true },
    { key: 'gastos_adquisicion', label: 'Gastos de adquisición', amount: t.acquisitionFees, minus: true },
  ]
  const end = t.transmission - steps.reduce((s, x) => s + x.amount, 0)
  const min = Math.min(0, end, t.result)
  const max = Math.max(t.transmission, 0, t.result)
  const range = max - min || 1
  const pct = (v: number) => ((v - min) / range) * 100
  const bars: WaterfallBar[] = [{ key: 'transmision', label: 'Valor de transmisión', amount: t.transmission, minus: false, left: pct(0), width: pct(t.transmission) - pct(0) }]
  let x = t.transmission
  for (const s of steps) {
    bars.push({ ...s, left: pct(x - s.amount), width: pct(x) - pct(x - s.amount) })
    x -= s.amount
  }
  const lo = Math.min(0, t.result)
  return { bars, result: { amount: t.result, left: pct(lo), width: pct(Math.max(0, t.result)) - pct(lo) } }
}
