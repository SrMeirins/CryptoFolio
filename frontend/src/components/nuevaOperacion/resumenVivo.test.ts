import { describe, it, expect } from 'vitest'
import type { ManualTxPreview, OperationType } from '../../api/portfolio'
import { construirResumen } from './resumenVivo'

const tipo = (id: string, fifoEffect: string, fiscalTreatment: string, badge = 'Etiqueta'): OperationType => ({
  id, category: 'X', label: id, description: '', helper: '', fiscalHelper: '', fiscalTreatment, fifoEffect, fields: [], badge, badgeColor: 'gray',
})
const preview = (p: Partial<ManualTxPreview> = {}): ManualTxPreview => ({ warnings: [], priceEur: null, estimatedGainLoss: null, affectedLots: [], ...p })

const VENTA = tipo('SELL_FIAT', 'CLOSE_LOT', 'CAPITAL_GAIN_LOSS', 'G/P Patrimonial')

describe('construirResumen: efecto en la cartera', () => {
  it('una venta saca el activo, mete euros y deja el saldo restante', () => {
    const r = construirResumen({ tipo: VENTA, campos: { asset: 'btc', amount: 0.5, cost_amount: 8000 }, preview: null, calculando: false, saldo: 2 })
    expect(r.cartera.map(l => l.etiqueta)).toEqual(['Sale', 'Entra', 'Saldo de BTC tras la operación'])
    expect(r.cartera[0].valor).toBe('−0,5 BTC')
    expect(r.cartera[2].valor).toContain('1,5')
    expect(r.avisos).toEqual([])
  })
  it('avisa si se vende más de lo que hay y no muestra saldo negativo', () => {
    const r = construirResumen({ tipo: VENTA, campos: { asset: 'BTC', amount: 3 }, preview: null, calculando: false, saldo: 2 })
    expect(r.avisos[0]).toContain('No hay saldo suficiente')
    expect(r.cartera.at(-1)?.valor).toBe('0 BTC')
  })
  it('una permuta mete lo recibido y saca lo entregado', () => {
    const r = construirResumen({
      tipo: tipo('BUY_CRYPTO', 'OPEN_AND_CLOSE_LOT', 'CAPITAL_GAIN_LOSS'),
      campos: { asset: 'ETH', amount: 2, cost_asset: 'usdc', cost_amount: 5000 }, preview: null, calculando: false, saldo: null,
    })
    expect(r.cartera.map(l => l.valor)).toEqual(['+2 ETH', '−5.000 USDC'])
  })
  it('una compra con comisión la muestra aparte', () => {
    const r = construirResumen({
      tipo: tipo('BUY_FIAT', 'OPEN_LOT', 'NO_TAXABLE_EVENT'), campos: { asset: 'BTC', amount: 1, fee_asset: 'EUR', fee_amount: 2 }, preview: null, calculando: false, saldo: null,
    })
    expect(r.cartera.map(l => l.etiqueta)).toEqual(['Entra', 'Comisión'])
  })
})

describe('construirResumen: efecto fiscal', () => {
  it('toma la ganancia del motor y no la aproximación del preview', () => {
    const p = preview({ estimatedGainLoss: 111, efecto: { gananciaPerdidaEur: 3000, ingresosEur: 8000, costeEur: 5000, consumos: [], lotesNuevos: [], faltantes: [], errores: [] } })
    const r = construirResumen({ tipo: VENTA, campos: {}, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.valor).toContain('3.000')
    expect(r.fiscal.valor?.startsWith('+')).toBe(true)
    expect(r.fiscal.tono).toBe('positivo')
  })
  it('una pérdida sale en negativo', () => {
    const p = preview({ efecto: { gananciaPerdidaEur: -250, ingresosEur: 0, costeEur: 250, consumos: [], lotesNuevos: [], faltantes: [], errores: [] } })
    const r = construirResumen({ tipo: VENTA, campos: {}, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.tono).toBe('negativo')
    expect(r.fiscal.valor).toContain('250')
  })
  it('sin simulación explica si calcula o si faltan campos', () => {
    expect(construirResumen({ tipo: VENTA, campos: {}, preview: null, calculando: true, saldo: null }).fiscal.detalle).toContain('Calculando')
    expect(construirResumen({ tipo: VENTA, campos: {}, preview: null, calculando: false, saldo: null }).fiscal.detalle).toContain('Completa')
  })
  it('un tipo sin efecto fiscal solo muestra su etiqueta', () => {
    const r = construirResumen({ tipo: tipo('DEPOSIT_FIAT', 'NO_EFFECT', 'NO_TAXABLE_EVENT', 'Sin efecto fiscal'), campos: {}, preview: null, calculando: false, saldo: null })
    expect(r.fiscal).toMatchObject({ valor: null, detalle: 'Sin efecto fiscal' })
  })
  it('un ingreso muestra el valor de lo recibido', () => {
    const p = preview({ newLot: { asset: 'ETH', quantity: 1, costBasisEur: 120, pricePerUnit: 120 } })
    const r = construirResumen({ tipo: tipo('STAKING_REWARD', 'OPEN_LOT', 'CAPITAL_INCOME', 'Rendimiento'), campos: {}, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.valor).toContain('120')
  })
  it('traslada los faltantes de lotes del motor como aviso', () => {
    const p = preview({ efecto: { gananciaPerdidaEur: 0, ingresosEur: 0, costeEur: 0, consumos: [], lotesNuevos: [], faltantes: [{ asset: 'BTC', cantidad: 0.25 }], errores: [] } })
    expect(construirResumen({ tipo: VENTA, campos: {}, preview: p, calculando: false, saldo: null }).avisos[0]).toContain('0,25 BTC')
  })
  it('si el motor no pudo simular no enseña la aproximación', () => {
    const r = construirResumen({ tipo: VENTA, campos: {}, preview: preview({ estimatedGainLoss: 111, efecto: null }), calculando: false, saldo: null })
    expect(r.fiscal.valor).toBeNull()
    expect(r.fiscal.detalle).toContain('No se pudo calcular')
  })
})
