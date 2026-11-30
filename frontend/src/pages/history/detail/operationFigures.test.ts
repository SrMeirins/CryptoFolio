import { describe, expect, it } from 'vitest'
import type { FiscalBreakdownRow, TransactionDetail } from '../../../api/portfolio'
import { makeTx } from '../../../test/fixtures/transaction'
import { operationFigures } from './operationFigures'

// Cifras de la cabecera por tipo de operación (#556), con datos sintéticos.
const norm = (s: string | null | undefined) => (s ?? '').replace(/\u00a0/g, ' ')
const row = (o: Partial<FiscalBreakdownRow>): FiscalBreakdownRow => ({
  consumption_id: 'c', asset: 'AAA', quantity: 1, acquired_at: '2025-01-01',
  transmission_eur: 0, transmission_fees_eur: 0, acquisition_eur: 0, acquisition_fees_eur: 0, gain_loss_eur: 0, ...o,
})
const detail = (o: Partial<TransactionDetail>): TransactionDetail => ({
  transaction: makeTx({}),
  fifo: { consumed: [], totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 }, opened: [] },
  origin: { import: null, source_rows: 0, original_rows: null },
  onchain: { tx_hash: null, address: null, network: null, tx_url: null, address_url: null },
  fiscal_years: [], fiscal: [], ...o,
})
const fig = (d: TransactionDetail, key: string) => operationFigures(d).figures.find(f => f.key === key)!

describe('operationFigures (#556)', () => {
  // Traspaso de 150 AAA con 0,4 AAA de comisión de red: valor 0,40 €, coste 0,70 €, resultado -0,30 €.
  const traspaso = detail({
    transaction: makeTx({ operation_type: 'WITHDRAW', asset: 'AAA', amount: '150', fee_asset: 'AAA', fee_amount: '0.4', fee_value_eur: 0.4, destination_wallet_name: 'Fría' }),
    fiscal: [row({ transmission_eur: 0.4, acquisition_eur: 0.69, acquisition_fees_eur: 0.01, gain_loss_eur: -0.3 })],
  })

  it('traspaso: coste y resultado son los de la comisión de red, con la relación explícita', () => {
    expect(fig(traspaso, 'coste').label).toBe('Coste de la comisión')
    expect(norm(fig(traspaso, 'coste').value)).toBe('0,70 €')
    expect(fig(traspaso, 'resultado')).toMatchObject({ label: 'Resultado de la comisión', tone: 'negative' })
    expect(norm(fig(traspaso, 'comision').value)).toBe('0,4 AAA (0,40 €)')
    expect(norm(operationFigures(traspaso).relation))
      .toBe('Resultado = valor de la comisión de red (0,40 €) - su coste de adquisición (0,70 €) = -0,30 €. Lo traspasado no tiene efecto fiscal.')
    for (const f of operationFigures(traspaso).figures) expect(f.tip.length).toBeGreaterThan(20)
  })

  it('traspaso sin comisión: coste y resultado no aplican, en texto', () => {
    const d = detail({ transaction: makeTx({ operation_type: 'WITHDRAW', destination_wallet_name: 'Fría' }) })
    expect(fig(d, 'coste')).toMatchObject({ value: null, note: 'No aplica' })
    expect(fig(d, 'resultado')).toMatchObject({ value: null, note: 'No aplica' })
    expect(fig(d, 'comision')).toMatchObject({ value: null, note: 'Sin comisión' })
    expect(operationFigures(d).relation).toContain('Sin efecto fiscal')
  })

  it('venta: valor transmitido menos coste de adquisición da el resultado', () => {
    const d = detail({
      transaction: makeTx({ operation_type: 'SELL', asset: 'AAA', amount: '0.5', cost_asset: 'EUR', cost_amount: '1000' }),
      fiscal: [row({ transmission_eur: 1000, transmission_fees_eur: 2, acquisition_eur: 600, acquisition_fees_eur: 1, gain_loss_eur: 397 })],
    })
    expect(fig(d, 'coste').label).toBe('Coste de adquisición')
    expect(norm(operationFigures(d).relation)).toBe('Resultado = valor transmitido (998,00 €, ya descontados los gastos) - coste de adquisición (601,00 €) = +397,00 €.')
  })

  it('compra: coste del lote y resultado que no aplica', () => {
    const d = detail({
      transaction: makeTx({ operation_type: 'BUY', asset: 'AAA', cost_asset: 'EUR', cost_amount: '50' }),
      fifo: { consumed: [], totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 }, opened: [{
        id: 'n', asset: 'AAA', wallet_name: 'Exchange', opened_at: '', is_closed: false, quantity_original: 2, quantity_remaining: 2,
        price_per_unit_eur: 25.5, fee_eur: 1, source: null, chain: [], consumed_by: [],
      }] },
    })
    expect(norm(fig(d, 'coste').value)).toBe('51,00 €')
    expect(fig(d, 'resultado').note).toBe('No aplica')
  })

  it('depósito de euros: nada aplica salvo la cantidad', () => {
    const d = detail({ transaction: makeTx({ operation_type: 'DEPOSIT_FIAT', asset: 'EUR', amount: '500' }) })
    expect(fig(d, 'coste').value).toBeNull()
    expect(operationFigures(d).relation).toBeNull()
  })
})
