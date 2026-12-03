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

// Traspaso, retirada y depósito (#676). Datos sintéticos.
describe('construirResumen: traspaso, retirada y depósito (#676)', () => {
  const TRASPASO = tipo('TRANSFER', 'MOVE_LOT', 'NO_TAXABLE_EVENT', 'Sin efecto fiscal, salvo la comisión')
  const nombres = (id: string) => ({ a: 'Binance', b: 'Tangem' }[id] ?? null)
  const consumo = (tipoFiscal: string, g: number) => ({ loteAbiertoEn: '2024-01-01T00:00:00.000Z', cantidad: 0.001, costeEur: 10, ingresosEur: 10 + g, gananciaPerdidaEur: g, tipoFiscal })
  const efecto = (consumos: ReturnType<typeof consumo>[]) => ({ gananciaPerdidaEur: consumos.reduce((s, c) => s + c.gananciaPerdidaEur, 0), ingresosEur: 0, costeEur: 0, consumos, lotesNuevos: [], faltantes: [], errores: [] })

  it('de la de origen sale lo que llega más la comisión, y el saldo la descuenta', () => {
    const r = construirResumen({ tipo: TRASPASO, campos: { asset: 'BTC', amount: 0.4, fee_amount: 0.001, from_wallet: 'a', to_wallet: 'b' }, preview: null, calculando: false, saldo: 1, nombreWallet: nombres })
    expect(r.cartera.map(l => l.valor)).toEqual(['−0,401 BTC', '+0,4 BTC', '−0,001 BTC', '0,599 BTC'])
    expect(r.cartera.slice(0, 2).map(l => l.nota)).toEqual(['de Binance', 'en Tangem'])
  })

  it('una retirada a una wallet externa lo dice', () => {
    const r = construirResumen({ tipo: { ...TRASPASO, id: 'WITHDRAW' }, campos: { asset: 'BTC', amount: 0.1, to_wallet: '__externa__' }, preview: null, calculando: false, saldo: null })
    expect(r.cartera[1]).toMatchObject({ valor: '+0,1 BTC', nota: 'en una wallet externa' })
  })

  it('con comisión en el mismo activo muestra su efecto fiscal, el del motor', () => {
    const p = preview({ efecto: efecto([consumo('NONE', 0), consumo('GANANCIA', 2)]) })
    const r = construirResumen({ tipo: TRASPASO, campos: { asset: 'BTC', amount: 0.4, fee_amount: 0.001 }, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.titulo).toBe('Efecto fiscal de la comisión')
    expect(r.fiscal.valor).toContain('2')
    expect(r.fiscal.tono).toBe('positivo')
  })

  it('con el criterio «Sumar al coste» la comisión no tiene efecto fiscal', () => {
    const p = preview({ efecto: efecto([consumo('NONE', 0)]) })
    const r = construirResumen({ tipo: TRASPASO, campos: { asset: 'BTC', amount: 0.4, fee_amount: 0.001 }, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.detalle).toContain('se suma')
  })

  it('sin comisión, sin efecto fiscal', () => {
    const r = construirResumen({ tipo: TRASPASO, campos: { asset: 'BTC', amount: 0.4 }, preview: null, calculando: false, saldo: null })
    expect(r.fiscal).toMatchObject({ titulo: 'Efecto fiscal', valor: null })
  })

  it('un depósito muestra el coste que se asigna al lote', () => {
    const p = preview({ efecto: { ...efecto([]), lotesNuevos: [{ asset: 'ETH', cantidad: 1, costeBaseEur: 2500, precioUnidadEur: 2500 }] } })
    const r = construirResumen({ tipo: tipo('DEPOSIT_CRYPTO', 'OPEN_LOT', 'NO_TAXABLE_EVENT'), campos: { asset: 'ETH', amount: 1 }, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.titulo).toBe('Coste del lote')
    expect(r.fiscal.valor).toContain('2.500')
  })
})
