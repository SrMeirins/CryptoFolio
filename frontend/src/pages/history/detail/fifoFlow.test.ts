import { describe, expect, it } from 'vitest'
import type { TransactionDetail } from '../../../api/portfolio'
import { flowDestinations, flowSummary, lotOrigin, sourceGroups } from './fifoFlow'

// Modelo del diagrama FIFO (#556), con datos sintéticos.
type Fifo = TransactionDetail['fifo']
type Consumed = Fifo['consumed'][number]
type Opened = Fifo['opened'][number]
const life = { quantity_original: 1, quantity_remaining: 0, chain: [], consumed_by: [] }
const BUY = { id: 'buy', operation_type: 'BUY', timestamp: '2025-01-01T00:00:00Z' }
const consumo = (o: Partial<Consumed>): Consumed => ({
  id: 'c', lot_id: 'l', asset: 'AAA', wallet_name: 'Exchange', opened_at: '2025-01-01T00:00:00Z', origin: BUY,
  quantity: 1, cost_eur: 1, proceeds_eur: 2, gain_loss_eur: 1, fiscal_event_type: 'GAIN', role: 'venta', destination_name: null, lot: life, ...o,
})
const lote = (o: Partial<Opened>): Opened => ({
  id: 'n', asset: 'AAA', wallet_name: 'Fría', opened_at: '2025-01-01T00:00:00Z', is_closed: false,
  quantity_original: 1, quantity_remaining: 1, price_per_unit_eur: 1, fee_eur: 0, source: null, chain: [], consumed_by: [], ...o,
})
const fifo = (consumed: Consumed[], opened: Opened[] = []): Fifo => ({ consumed, opened, totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 } })

// Traspaso de 150 AAA en tres lotes a «Fría», con 0,4 AAA de comisión de red pagada con dos lotes.
const traspaso = fifo(
  [
    consumo({ id: 'f1', lot_id: 'a', quantity: 0.3, role: 'comision_red', destination_name: 'Fría' }),
    consumo({ id: 'f2', lot_id: 'b', quantity: 0.1, role: 'comision_red', destination_name: 'Fría' }),
    consumo({ id: 't1', lot_id: 'a', quantity: 50, fiscal_event_type: 'NONE', role: 'traslado', destination_name: 'Fría' }),
    consumo({ id: 't2', lot_id: 'b', quantity: 60, fiscal_event_type: 'NONE', role: 'traslado', destination_name: 'Fría' }),
    consumo({ id: 't3', lot_id: 'c', quantity: 40, fiscal_event_type: 'NONE', role: 'traslado', destination_name: 'Fría', origin: { id: 'w', operation_type: 'WITHDRAW', timestamp: '2025-02-01T00:00:00Z' } }),
  ],
  [lote({ id: 'n1', quantity_original: 50, source: BUY }), lote({ id: 'n2', quantity_original: 60, source: BUY }), lote({ id: 'n3', quantity_original: 40, source: BUY })],
)

describe('flowDestinations (#556)', () => {
  it('agrupa los lotes que van al mismo sitio y la comisión de red sale una sola vez', () => {
    const d = flowDestinations(traspaso)
    expect(d.map(x => [x.label, x.quantity, x.lotIds.length])).toEqual([['Traslado a Fría', 150, 3], ['Comisión de red', 0.4, 0]])
  })

  it('una venta de dos lotes va a una sola salida «Venta» con la suma', () => {
    const d = flowDestinations(fifo([consumo({ lot_id: 'a', quantity: 0.3 }), consumo({ id: 'c2', lot_id: 'b', quantity: 0.2 })]))
    expect(d).toEqual([expect.objectContaining({ label: 'Venta', quantity: 0.5, lotIds: [], neutral: false })])
  })

  it('la parte reubicada por el FIFO global se nombra como reubicación (#476)', () => {
    const d = flowDestinations(fifo(
      [consumo({}), consumo({ id: 'c2', role: 'reubicacion', fiscal_event_type: 'NONE', destination_name: 'Fría' })],
      [lote({ source: BUY })],
    ))
    expect(d.map(x => x.label)).toEqual(['Reubicado a Fría', 'Venta'])
  })

  it('una compra abre un lote nuevo', () => {
    expect(flowDestinations(fifo([], [lote({ wallet_name: 'Exchange' })]))[0]).toMatchObject({ label: 'Lote nuevo en Exchange', kind: 'nuevo' })
  })
})

describe('sourceGroups (#556)', () => {
  it('agrupa por lo que se hace con las unidades: primero la comisión, después el traspaso', () => {
    const g = sourceGroups(traspaso)
    expect(g.map(x => [x.title, x.quantity, x.lots.length])).toEqual([['Pagan la comisión de red', 0.4, 2], ['Se traspasan a Fría', 150, 3]])
    expect(g[1].explanation).toContain('sin efecto fiscal')
  })

  it('explica un lote que no viene de una compra', () => {
    expect(lotOrigin({ origin: BUY }).note).toBeNull()
    expect(lotOrigin({ origin: { id: 'w', operation_type: 'WITHDRAW', timestamp: '' } }).note).toContain('Llegó por un traspaso')
    expect(lotOrigin({ origin: { id: 's', operation_type: 'SELL', timestamp: '' } }).note).toContain('FIFO global')
    // Un lote abierto por una retirada pero reubicado (no en su destino) lo dice la cadena (#556).
    const reubicado = { origin: { id: 'w', operation_type: 'WITHDRAW', timestamp: '' }, lot: { chain: [
      { lot_id: 'a', wallet_name: 'X', quantity: 1, transaction_id: 'b', operation_type: 'BUY', timestamp: '', kind: 'origen' as const },
      { lot_id: 'c', wallet_name: 'Y', quantity: 1, transaction_id: 'w', operation_type: 'WITHDRAW', timestamp: '', kind: 'reubicacion' as const },
    ] } }
    expect(lotOrigin(reubicado).note).toContain('FIFO global')
  })
})

describe('flowSummary (#556): resumen corto del diagrama', () => {
  it('traspaso: total, lotes y destinos agrupados, sin una lista por lote', () => {
    expect(flowSummary(traspaso)).toBe('Salen 150,4 AAA de 3 lotes: 150 AAA a Fría y 0,4 AAA para la comisión de red.')
  })

  it('venta', () => {
    expect(flowSummary(fifo([consumo({ lot_id: 'a', quantity: 0.3 }), consumo({ id: 'c2', lot_id: 'b', quantity: 0.2 })])))
      .toBe('Salen 0,5 AAA de 2 lotes, vendidos.')
  })

  it('permuta: lo que sale y lo que entra', () => {
    expect(flowSummary(fifo([consumo({ role: 'permuta', quantity: 1 })], [lote({ asset: 'BBB', wallet_name: 'Exchange', quantity_original: 20 })])))
      .toBe('Salen 1 AAA de 1 lote, entregados en la permuta. Entran 20 BBB en un lote nuevo en Exchange.')
  })

  it('compra', () => {
    expect(flowSummary(fifo([], [lote({ wallet_name: 'Exchange', quantity_original: 2 })])))
      .toBe('Entran en tu cartera 2 AAA en un lote nuevo en Exchange.')
  })

  it('no cuenta dos veces las unidades reubicadas', () => {
    expect(flowSummary(fifo(
      [consumo({ lot_id: 'a', quantity: 1 }), consumo({ id: 'c2', lot_id: 'b', role: 'reubicacion', fiscal_event_type: 'NONE', destination_name: 'Fría', quantity: 1 })],
      [lote({ source: BUY, quantity_original: 1 })],
    ))).toBe('Salen 1 AAA de 1 lote, vendidos. Además, 1 AAA se reubica a Fría, sin efecto fiscal.')
  })

  it('sin lotes', () => {
    expect(flowSummary(fifo([]))).toBe('No mueve lotes FIFO.')
  })
})

describe('pago de comisión en BNB dentro de una venta (#556)', () => {
  it('su grupo se rotula «Pago de comisión» y explica qué pasa con su valor', () => {
    const g = sourceGroups(fifo([consumo({}), consumo({ id: 'b', lot_id: 'bnb', asset: 'BNB', role: 'comision', quantity: 0.01 })]), { operation_type: 'SELL', asset: 'AAA' })
    const fee = g.find(x => x.role === 'comision')!
    expect(fee.title).toBe('Pago de comisión')
    expect(fee.explanation).toContain('Su valor se resta de lo obtenido.')
    expect(flowDestinations(fifo([consumo({ asset: 'BNB', role: 'comision' })])).map(d => d.label)).toEqual(['Pago de comisión'])
  })
})
