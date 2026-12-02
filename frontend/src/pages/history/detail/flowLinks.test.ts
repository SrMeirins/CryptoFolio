import { describe, expect, it } from 'vitest'
import type { TransactionDetail } from '../../../api/portfolio'
import { flowDestinations } from './fifoFlowModel'
import { destFate, flowSources } from './flowLinks'

// Tarjetas y enlaces del diagrama de flujo FIFO (#556), con datos sintéticos.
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
  quantity_original: 1, quantity_remaining: 1, price_per_unit_eur: 1, fee_eur: 0, source: BUY, chain: [], consumed_by: [], ...o,
})
const fifo = (consumed: Consumed[], opened: Opened[] = []): Fifo => ({ consumed, opened, totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 } })

// Traspaso: el lote «a» paga la comisión y traspasa 1,5; el «b» traspasa 1.
const traspaso = fifo([
  consumo({ id: 'f', lot_id: 'a', quantity: 0.01, cost_eur: 0.8, gain_loss_eur: 0.4, role: 'comision_red', destination_name: 'Fría' }),
  consumo({ id: 't1', lot_id: 'a', quantity: 1.5, cost_eur: 120, fiscal_event_type: 'NONE', gain_loss_eur: 0, role: 'traslado', destination_name: 'Fría' }),
  consumo({ id: 't2', lot_id: 'b', quantity: 1, cost_eur: 95, fiscal_event_type: 'NONE', gain_loss_eur: 0, role: 'traslado', destination_name: 'Fría' }),
], [lote({ id: 'n1', quantity_original: 1.5 }), lote({ id: 'n2', quantity_original: 1 })])

describe('flowSources (#556)', () => {
  it('una tarjeta por lote, en el orden del FIFO, con su cantidad y su coste', () => {
    const s = flowSources(traspaso)
    expect(s.map(x => [x.lotId, x.quantity, x.cost])).toEqual([['a', 1.51, 120.8], ['b', 1, 95]])
  })

  it('el resultado solo suma lo que tiene efecto fiscal', () => {
    const [a, b] = flowSources(traspaso)
    expect(a.result).toBeCloseTo(0.4)
    expect(b.result).toBeNull()
  })

  it('cada parte enlaza con su destino y lleva un texto corto', () => {
    const [a] = flowSources(traspaso)
    const keys = flowDestinations(traspaso).map(d => d.key)
    expect(a.fates.map(f => [f.fate, f.label, f.destKey])).toEqual([
      ['tax', '0,01 comisión de red', 'salida-comision_red-AAA'],
      ['move', '1,5 a Fría', 'traslado-Fría-AAA'],
    ])
    for (const f of a.fates) expect(keys).toContain(f.destKey)
  })

  it('venta de varios lotes: todos van a la misma salida', () => {
    const s = flowSources(fifo([consumo({ lot_id: 'x', quantity: 2 }), consumo({ id: 'd', lot_id: 'y', quantity: 3 })]))
    expect(s.flatMap(x => x.fates.map(f => [f.label, f.destKey]))).toEqual([['2 vendidas', 'salida-venta-AAA'], ['3 vendidas', 'salida-venta-AAA']])
  })

  it('la parte reubicada enlaza con el lote reubicado, no con un traslado', () => {
    const f = fifo([
      consumo({ id: 'r', lot_id: 'v', quantity: 2, fiscal_event_type: 'NONE', role: 'reubicacion', destination_name: 'Fría' }),
      consumo({ id: 't', lot_id: 'w', quantity: 3, fiscal_event_type: 'NONE', role: 'traslado', destination_name: 'Ledger' }),
    ], [lote({ id: 'n1', wallet_name: 'Fría', quantity_original: 2 }), lote({ id: 'n2', wallet_name: 'Ledger', quantity_original: 3 })])
    const keys = flowDestinations(f).map(d => d.key)
    const [v, w] = flowSources(f)
    expect(v.fates[0].destKey).toBe('reubicacion-Fría-AAA')
    expect(w.fates[0].destKey).toBe('traslado-Ledger-AAA')
    for (const k of [v.fates[0].destKey, w.fates[0].destKey]) expect(keys).toContain(k)
  })

  it('un traslado sin wallet de destino enlaza con el lote trasladado del mismo activo', () => {
    const [s] = flowSources(fifo([consumo({ fiscal_event_type: 'NONE', role: 'traslado', destination_name: null })], [lote({})]))
    expect(s.fates[0]).toMatchObject({ destKey: 'traslado-Fría-AAA', label: '1 a otra wallet' })
  })

  it('varios traslados de un lote a wallets externas distintas lo dicen en el chip', () => {
    const [s] = flowSources(fifo([
      consumo({ fiscal_event_type: 'NONE', role: 'traslado', destination_name: 'X' }),
      consumo({ id: 'd', fiscal_event_type: 'NONE', role: 'traslado', destination_name: 'Y' }),
    ]))
    expect(s.fates).toEqual([{ fate: 'move', quantity: 2, destKey: 'salida-traslado-AAA', label: '2 a varias wallets' }])
  })

  it('un traslado sin lote abierto (destino externo) va a su salida', () => {
    const [s] = flowSources(fifo([consumo({ fiscal_event_type: 'NONE', role: 'traslado', destination_name: 'Fuera' })]))
    expect(s.fates[0].destKey).toBe('salida-traslado-AAA')
  })
})

describe('destFate (#556)', () => {
  it('lote nuevo, solo se mueve o sale con efecto fiscal', () => {
    expect(destFate({ kind: 'nuevo', neutral: false })).toBe('new')
    expect(destFate({ kind: 'traslado', neutral: true })).toBe('move')
    expect(destFate({ kind: 'salida', neutral: false })).toBe('tax')
  })
})
