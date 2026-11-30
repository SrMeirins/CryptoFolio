import { describe, expect, it } from 'vitest'
import type { TransactionDetail } from '../../../api/portfolio'
import { flowDestinations, flowSummary } from './fifoFlow'

// Modelo del diagrama FIFO (#556), con datos sintéticos.
type Fifo = TransactionDetail['fifo']
type Consumed = Fifo['consumed'][number]
type Opened = Fifo['opened'][number]
const life = { quantity_original: 1, quantity_remaining: 0, consumed_by: [] }
const consumo = (o: Partial<Consumed>): Consumed => ({
  id: 'c', lot_id: 'l', asset: 'AAA', wallet_name: 'Exchange', opened_at: '2025-01-01T00:00:00Z',
  origin: { id: 'buy', operation_type: 'BUY', timestamp: '2025-01-01T00:00:00Z' },
  quantity: 1, cost_eur: 1, proceeds_eur: 2, gain_loss_eur: 1, fiscal_event_type: 'GAIN', role: 'venta', destination_name: null, lot: life, ...o,
})
const lote = (o: Partial<Opened>): Opened => ({
  id: 'n', asset: 'AAA', wallet_name: 'Fría', opened_at: '2025-01-01T00:00:00Z', is_closed: false,
  quantity_original: 1, quantity_remaining: 1, price_per_unit_eur: 1, fee_eur: 0, source: null, consumed_by: [], ...o,
})
const fifo = (consumed: Consumed[], opened: Opened[] = []): Fifo => ({ consumed, opened, totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 } })

describe('flowDestinations (#556)', () => {
  it('una venta de dos lotes va a una sola salida «Venta» con la suma', () => {
    const d = flowDestinations(fifo([consumo({ lot_id: 'a', quantity: 0.3 }), consumo({ id: 'c2', lot_id: 'b', quantity: 0.2 })]))
    expect(d).toEqual([expect.objectContaining({ label: 'Venta', quantity: 0.5, lotId: null, neutral: false })])
  })

  it('un traslado va a los lotes que abre; la comisión de red es una salida aparte', () => {
    const src = { id: 'buy', operation_type: 'BUY', timestamp: '2025-01-01T00:00:00Z' }
    const d = flowDestinations(fifo(
      [consumo({ role: 'comision_red', quantity: 0.01 }), consumo({ id: 'c2', role: 'traslado', fiscal_event_type: 'NONE', destination_name: 'Fría', quantity: 9 })],
      [lote({ quantity_original: 9, source: src })],
    ))
    expect(d.map(x => x.label)).toEqual(['Traslado a Fría', 'Comisión de red'])
    expect(d[0]).toMatchObject({ lotId: 'n', neutral: true })
  })

  it('la parte reubicada por el FIFO global se nombra como reubicación (#476)', () => {
    const src = { id: 'buy', operation_type: 'BUY', timestamp: '2025-01-01T00:00:00Z' }
    const d = flowDestinations(fifo(
      [consumo({}), consumo({ id: 'c2', role: 'reubicacion', fiscal_event_type: 'NONE', destination_name: 'Fría' })],
      [lote({ source: src })],
    ))
    expect(d.map(x => x.label)).toEqual(['Reubicado a Fría', 'Venta'])
  })

  it('una compra abre un lote nuevo', () => {
    expect(flowDestinations(fifo([], [lote({ wallet_name: 'Exchange' })]))[0].label).toBe('Lote nuevo en Exchange')
  })
})

describe('flowSummary (#556): alternativa en texto del diagrama', () => {
  it('venta', () => {
    expect(flowSummary(fifo([consumo({ lot_id: 'a', quantity: 0.3 }), consumo({ id: 'c2', lot_id: 'b', quantity: 0.2 })])))
      .toBe('Salen 0,5 AAA de 2 lotes y van a: venta (0,5 AAA).')
  })

  it('compra', () => {
    expect(flowSummary(fifo([], [lote({ wallet_name: 'Exchange', quantity_original: 2 })])))
      .toBe('No sale de ningún lote: entra en tu cartera como lote nuevo en Exchange (2 AAA).')
  })

  it('sin lotes', () => {
    expect(flowSummary(fifo([]))).toBe('No mueve lotes FIFO.')
  })
})

describe('flowSummary con reubicación (#476, #556)', () => {
  it('no cuenta dos veces las unidades reubicadas', () => {
    const src = { id: 'buy', operation_type: 'BUY', timestamp: '2025-01-01T00:00:00Z' }
    const s = flowSummary(fifo(
      [consumo({ lot_id: 'a', quantity: 1 }), consumo({ id: 'c2', lot_id: 'b', role: 'reubicacion', fiscal_event_type: 'NONE', destination_name: 'Fría', quantity: 1 })],
      [lote({ source: src, quantity_original: 1 })],
    ))
    expect(s).toBe('Salen 1 AAA de 1 lote y van a: venta (1 AAA). Además, 1 AAA se reubica a Fría sin efecto fiscal.')
  })
})
