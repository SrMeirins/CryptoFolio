import { describe, expect, it } from 'vitest'
import type { FiscalBreakdownRow } from '../../../api/portfolio'
import { breakdownMatches, fiscalTotals } from './fiscalBreakdown'

// Desglose fiscal del detalle (#556), con datos sintéticos.
const row = (o: Partial<FiscalBreakdownRow>): FiscalBreakdownRow => ({
  consumption_id: 'c', asset: 'AAA', quantity: 1, acquired_at: '2025-01-01',
  transmission_eur: 0, transmission_fees_eur: 0, acquisition_eur: 0, acquisition_fees_eur: 0, gain_loss_eur: 0, ...o,
})

describe('fiscalTotals (#556)', () => {
  it('sin consumos con efecto fiscal no hay desglose', () => {
    expect(fiscalTotals([])).toBeNull()
  })

  it('la suma del desglose coincide con el resultado de la operación', () => {
    // Dos lotes: transmisión 1.000 con 2 de gastos; adquisición 600 + 1 y 300 + 0,5.
    const t = fiscalTotals([
      row({ transmission_eur: 666.67, transmission_fees_eur: 1.33, acquisition_eur: 600, acquisition_fees_eur: 1, gain_loss_eur: 64.34 }),
      row({ transmission_eur: 333.33, transmission_fees_eur: 0.67, acquisition_eur: 300, acquisition_fees_eur: 0.5, gain_loss_eur: 32.16 }),
    ])!
    expect(t.transmission).toBeCloseTo(1000, 8)
    expect(t.transmissionFees).toBeCloseTo(2, 8)
    expect(t.acquisition).toBeCloseTo(900, 8)
    expect(t.acquisitionFees).toBeCloseTo(1.5, 8)
    expect(t.result).toBeCloseTo(96.5, 8)
    expect(t.computed).toBeCloseTo(t.result, 8)
    expect(breakdownMatches(t)).toBe(true)
  })

  it('una pérdida también cuadra', () => {
    const t = fiscalTotals([row({ transmission_eur: 50, transmission_fees_eur: 1, acquisition_eur: 80, acquisition_fees_eur: 2, gain_loss_eur: -33 })])!
    expect(t.computed).toBeCloseTo(-33, 8)
    expect(breakdownMatches(t)).toBe(true)
  })

  it('detecta un desglose que no cuadra', () => {
    expect(breakdownMatches(fiscalTotals([row({ transmission_eur: 10, gain_loss_eur: 5 })])!)).toBe(false)
  })
})
