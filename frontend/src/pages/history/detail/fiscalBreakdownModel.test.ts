import { describe, expect, it } from 'vitest'
import type { FiscalBreakdownRow } from '../../../api/portfolio'
import { blockTitle, breakdownMatches, byAssetGroups, fiscalTotals, roundingDiffers, transmittedAsset } from './fiscalBreakdownModel'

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
    expect(breakdownMatches(t, 96.5)).toBe(true)
  })

  it('una pérdida también cuadra', () => {
    const t = fiscalTotals([row({ transmission_eur: 50, transmission_fees_eur: 1, acquisition_eur: 80, acquisition_fees_eur: 2, gain_loss_eur: -33 })])!
    expect(t.computed).toBeCloseTo(-33, 8)
    expect(breakdownMatches(t, -33)).toBe(true)
  })

  it('detecta un desglose que no cuadra', () => {
    // Se compara con el resultado del FIFO de la operación, que es otra fuente.
    expect(breakdownMatches(fiscalTotals([row({ transmission_eur: 10, gain_loss_eur: 10 })])!, 5)).toBe(false)
  })
})

describe('comisión en un tercer activo (#556)', () => {
  // Venta de AAA con comisión en BNB: la comisión resta de la transmisión de AAA y el BNB es su propia transmisión.
  const rows = [
    row({ asset: 'AAA', transmission_eur: 1000, transmission_fees_eur: 3, acquisition_eur: 600, gain_loss_eur: 397 }),
    row({ consumption_id: 'b', asset: 'BNB', transmission_eur: 3, acquisition_eur: 2, gain_loss_eur: 1 }),
  ]

  it('agrupa por activo y el total cuadra con el resultado del FIFO', () => {
    expect(byAssetGroups(rows).map(g => g.asset)).toEqual(['AAA', 'BNB'])
    const t = fiscalTotals(rows)!
    expect(t.result).toBeCloseTo(398, 8)
    expect(breakdownMatches(t, 398)).toBe(true)
  })

  it('el activo que entrega es el de la fila en una venta y el de coste en una compra', () => {
    expect(transmittedAsset({ operation_type: 'SELL', asset: 'AAA', cost_asset: 'EUR' })).toBe('AAA')
    expect(transmittedAsset({ operation_type: 'BUY', asset: 'EUR', cost_asset: 'AAA' })).toBe('AAA')
  })
})

describe('roundingDiffers (#556)', () => {
  it('avisa cuando las líneas redondeadas no suman el resultado redondeado', () => {
    // 210,294 - 0,214 - 400,764 - 0,344 = -191,028: las líneas suman -191,02 y el resultado es -191,03.
    expect(roundingDiffers(fiscalTotals([row({ transmission_eur: 210.294, transmission_fees_eur: 0.214, acquisition_eur: 400.764, acquisition_fees_eur: 0.344, gain_loss_eur: -191.028 })])!)).toBe(true)
    expect(roundingDiffers(fiscalTotals([row({ transmission_eur: 30, acquisition_eur: 20, gain_loss_eur: 10 })])!)).toBe(false)
  })
})

describe('blockTitle (#556)', () => {
  it('la venta, la comisión de red de un traspaso y el pago de comisión en otro activo', () => {
    expect(blockTitle({ operation_type: 'SELL', asset: 'AAA', cost_asset: 'EUR' }, 'AAA')).toBe('Venta de AAA')
    expect(blockTitle({ operation_type: 'WITHDRAW', asset: 'AAA', cost_asset: null }, 'AAA')).toBe('Comisión de red en AAA')
    expect(blockTitle({ operation_type: 'BUY', asset: 'BBB', cost_asset: 'EUR' }, 'BNB')).toBe('Pago de comisión en BNB')
  })
})
