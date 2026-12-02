import { describe, expect, it } from 'vitest'
import type { TransactionDetail } from '../../../api/portfolio'
import { segmentShares, unitBars } from './unitBarModel'

// Barra de unidades de la cabecera (#556), con datos sintéticos.
type Fifo = TransactionDetail['fifo']
type Consumed = Fifo['consumed'][number]
const life = { quantity_original: 1, quantity_remaining: 0, chain: [], consumed_by: [] }
const consumo = (o: Partial<Consumed>): Consumed => ({
  id: 'c', lot_id: 'l', asset: 'AAA', wallet_name: 'A', opened_at: '2025-01-01T00:00:00Z', origin: { id: 'b', operation_type: 'BUY', timestamp: '' },
  quantity: 1, cost_eur: 1, proceeds_eur: 2, gain_loss_eur: 1, fiscal_event_type: 'GAIN', role: 'venta', destination_name: null, lot: life, ...o,
})
const fifo = (consumed: Consumed[], opened: Fifo['opened'] = []): Fifo => ({ consumed, opened, totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 } })

describe('segmentShares (#556)', () => {
  it('reparte en proporción y suma 1', () => {
    const s = segmentShares([3, 1])
    expect(s[0]).toBeCloseTo(0.75)
    expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1)
  })

  it('un tramo diminuto conserva un mínimo visible', () => {
    const [big, tiny] = segmentShares([2.5, 0.01])
    expect(tiny).toBeGreaterThan(0.03)
    expect(big + tiny).toBeCloseTo(1)
  })

  it('sin cantidades reparte por igual y no divide entre cero', () => {
    expect(segmentShares([0, 0])).toEqual([0.5, 0.5])
    expect(segmentShares([])).toEqual([])
  })
})

describe('unitBars (#556)', () => {
  it('traspaso con comisión de red: lo traspasado sin efecto fiscal y la comisión al final', () => {
    const bars = unitBars(fifo([
      consumo({ quantity: 0.01, role: 'comision_red', destination_name: 'Fría' }),
      consumo({ id: 't', quantity: 2.5, fiscal_event_type: 'NONE', role: 'traslado', destination_name: 'Fría' }),
    ]))
    expect(bars).toHaveLength(1)
    expect(bars[0].title).toBe('Qué pasa con las 2,51 AAA que salen')
    expect(bars[0].segments.map(s => [s.fate, s.quantity, s.label])).toEqual([['move', 2.5, 'Traspasadas a Fría'], ['tax', 0.01, 'Comisión de red']])
  })

  it('una comisión de red sumada al coste no tiene efecto fiscal', () => {
    const [bar] = unitBars(fifo([consumo({ role: 'comision_red', fiscal_event_type: 'NONE' })]))
    expect(bar.segments[0].fate).toBe('move')
  })

  it('compra con comisión en BNB: primero lo que entra, después lo que sale', () => {
    const bars = unitBars(fifo([consumo({ asset: 'BNB', quantity: 0.005, role: 'comision' })], [{
      id: 'n', asset: 'BBB', wallet_name: 'Exchange', opened_at: '', is_closed: false, quantity_original: 3, quantity_remaining: 3,
      price_per_unit_eur: 1, fee_eur: 0, source: null, chain: [], consumed_by: [],
    }]))
    expect(bars.map(b => b.title)).toEqual(['Entran 3 BBB', 'Qué pasa con las 0,005 BNB que salen'])
    expect(bars[0].segments[0]).toMatchObject({ fate: 'new', label: 'Lote nuevo en Exchange' })
  })

  it('un lote abierto por un traspaso no cuenta como entrada', () => {
    const bars = unitBars(fifo([], [{
      id: 'n', asset: 'AAA', wallet_name: 'Fría', opened_at: '', is_closed: false, quantity_original: 1, quantity_remaining: 1,
      price_per_unit_eur: 1, fee_eur: 0, source: { id: 'b', operation_type: 'BUY', timestamp: '' }, chain: [], consumed_by: [],
    }]))
    expect(bars).toEqual([])
  })
})
