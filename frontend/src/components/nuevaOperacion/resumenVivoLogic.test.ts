import { describe, it, expect } from 'vitest'
import type { ManualTxPreview, OperationType } from '../../api/portfolio'
import { avisoSaldo, construirResumen } from './resumenVivoLogic'

const tipo = (id: string, fifoEffect: string, fiscalTreatment: string, badge = 'Etiqueta'): OperationType => ({
  id, category: 'X', label: id, description: '', helper: '', fiscalHelper: '', fiscalTreatment, fifoEffect, fields: [], badge, badgeColor: 'gray',
})
const preview = (p: Partial<ManualTxPreview> = {}): ManualTxPreview => ({ warnings: [], priceEur: null, estimatedGainLoss: null, ...p })

const VENTA = tipo('SELL_FIAT', 'CLOSE_LOT', 'CAPITAL_GAIN_LOSS', 'G/P Patrimonial')

describe('construirResumen: efecto en la cartera', () => {
  it('una venta saca el activo, mete euros y deja el saldo restante', () => {
    const r = construirResumen({ tipo: VENTA, campos: { asset: 'btc', amount: 0.5, cost_amount: 8000 }, preview: null, calculando: false, saldo: 2 })
    expect(r.cartera.map(l => l.etiqueta)).toEqual(['Sale', 'Entra', 'Saldo actual de BTC, tras la operación'])
    expect(r.cartera[0].valor).toBe('−0,5 BTC')
    expect(r.cartera[2].valor).toContain('1,5')
    expect(r.avisos).toEqual([])
  })
  it('una comisión mayor que lo cobrado añade su aviso al resumen (#704)', () => {
    const efecto = { gananciaPerdidaEur: -5.5, ingresosEur: 0, costeEur: 1, consumos: [], lotesNuevos: [], faltantes: [], errores: [],
      comisionesMayores: [{ asset: 'DUST', fecha: '2024-09-03', excesoEur: 1234.5 }] }
    const r = construirResumen({ tipo: VENTA, campos: { asset: 'DUST', amount: 100, cost_amount: 0.5 }, preview: preview({ efecto }), calculando: false, saldo: null })
    expect(r.avisos).toHaveLength(1)
    expect(r.avisos[0]).toMatch(/^DUST, 3 sept 2024: la comisión supera lo cobrado en 1\.234,50\s€\. La operación queda sin valor de transmisión/)
  })
  it('un activo sin precio de mercado añade su aviso al resumen (#706)', () => {
    const efecto = { gananciaPerdidaEur: -100, ingresosEur: 0, costeEur: 100, consumos: [], lotesNuevos: [], faltantes: [], errores: [],
      sinPrecio: [{ asset: 'BBB', fecha: '2024-02-01' }] }
    const r = construirResumen({ tipo: VENTA, campos: { asset: 'BBB', amount: 1, cost_amount: 0 }, preview: preview({ efecto }), calculando: false, saldo: null })
    expect(r.avisos).toEqual(['BBB, 1 feb 2024: no hay precio de mercado y se ha valorado a 0 €. Vuelve a calcular cuando haya conexión o indica el precio en la operación.'])
  })
  it('si se vende más de lo que hay no muestra saldo negativo, y el aviso va junto al campo (#551)', () => {
    const r = construirResumen({ tipo: VENTA, campos: { asset: 'BTC', amount: 3 }, preview: null, calculando: false, saldo: 2 })
    expect(r.avisos).toEqual([])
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
  const consumo = (gananciaPerdidaEur: number, tipoFiscal: string) => ({ loteAbiertoEn: '2024-01-01T00:00:00Z', cantidad: 1, costeEur: 100, ingresosEur: 100 + gananciaPerdidaEur, gananciaPerdidaEur, tipoFiscal })
  const conConsumos = (consumos: ReturnType<typeof consumo>[]) => preview({ efecto: {
    gananciaPerdidaEur: consumos.reduce((s, c) => s + c.gananciaPerdidaEur, 0), ingresosEur: 0, costeEur: 0, consumos, lotesNuevos: [], faltantes: [], errores: [] } })

  it('una pérdida no computable (#708) lo dice en el título, sin el tono de pérdida, y explica por qué no resta', () => {
    const p = conConsumos([consumo(-50, 'NO_COMPUTABLE')])
    const donar = construirResumen({ tipo: tipo('GIFT_SENT', 'CLOSE_LOT', 'CAPITAL_GAIN_LOSS'), campos: {}, preview: p, calculando: false, saldo: null })
    expect(donar.fiscal).toMatchObject({ titulo: 'Pérdida que no computa', tono: 'neutro' })
    expect(donar.fiscal.valor).toContain('50')
    expect(donar.fiscal.detalle).toContain('la pérdida de una donación no computa')
    const perder = construirResumen({ tipo: tipo('LOST', 'CLOSE_LOT', 'CAPITAL_GAIN_LOSS'), campos: {}, preview: p, calculando: false, saldo: null })
    expect(perder.fiscal.detalle).toContain('justificada')
  })

  it('una donación con un lote en ganancia y otro en pérdida enseña lo que computa y, aparte, lo que no (#708)', () => {
    const p = conConsumos([consumo(30, 'GAIN'), consumo(-80, 'NO_COMPUTABLE')])
    const r = construirResumen({ tipo: tipo('GIFT_SENT', 'CLOSE_LOT', 'CAPITAL_GAIN_LOSS'), campos: {}, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.titulo).toBe('Ganancia o pérdida que computa')
    expect(r.fiscal.valor).toMatch(/^\+30,00\s€$/)
    expect(r.fiscal.tono).toBe('positivo')
    expect(r.fiscal.noComputa?.todo).toBe(false)
    expect(r.fiscal.noComputa?.texto).toMatch(/80,00\s€ no computa/)
    expect(r.fiscal.detalle).toMatch(/80,00\s€ no computa/)
  })

  it('una donación con la comisión en otro activo: la pérdida de la comisión computa y la de la donación no (#708)', () => {
    const p = conConsumos([consumo(-60, 'NO_COMPUTABLE'), consumo(-5, 'LOSS')])
    const r = construirResumen({ tipo: tipo('GIFT_SENT', 'CLOSE_LOT', 'CAPITAL_GAIN_LOSS'), campos: {}, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.titulo).toBe('Ganancia o pérdida que computa')
    expect(r.fiscal.valor).toContain('5,00')
    expect(r.fiscal.tono).toBe('negativo')
    expect(r.fiscal.detalle).toMatch(/60,00\s€ no computa/)
  })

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
    const p = preview({ efecto: { gananciaPerdidaEur: null, ingresosEur: 0, costeEur: 0, consumos: [], lotesNuevos: [{ asset: 'ETH', cantidad: 1, costeBaseEur: 120, precioUnidadEur: 120 }], faltantes: [], errores: [] } })
    const r = construirResumen({ tipo: tipo('STAKING_REWARD', 'OPEN_LOT', 'CAPITAL_INCOME', 'Rendimiento'), campos: {}, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.valor).toContain('120')
  })
  it('airdrop, minería y cashback se titulan como ganancia de la base general (#719)', () => {
    const p = preview({ efecto: { gananciaPerdidaEur: null, ingresosEur: 0, costeEur: 0, consumos: [], lotesNuevos: [{ asset: 'ETH', cantidad: 1, costeBaseEur: 50, precioUnidadEur: 50 }], faltantes: [], errores: [] } })
    const r = construirResumen({ tipo: tipo('AIRDROP', 'OPEN_LOT', 'GENERAL_INCOME', 'Base general'), campos: {}, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.titulo).toBe('Ganancia estimada (base general)')
    expect(r.fiscal.detalle).toBe('Base general: ganancia no derivada de transmisión. Valor de lo recibido en la fecha.')
    expect(construirResumen({ tipo: tipo('AIRDROP', 'OPEN_LOT', 'GENERAL_INCOME', 'Base general'), campos: {}, preview: null, calculando: false, saldo: null }).fiscal.titulo).toBe('Ganancia estimada (base general)')
  })
  it('sin simulación da el motivo del servidor (#551)', () => {
    const p = preview({ efecto: null, motivoSinEfecto: 'Falta el importe en euros' })
    expect(construirResumen({ tipo: VENTA, campos: {}, preview: p, calculando: false, saldo: null }).fiscal.detalle).toBe('Falta el importe en euros')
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

describe('construirResumen: transferencia interna con comisión (#679)', () => {
  const INTERNA = tipo('TRANSFER_INTERNAL', 'MOVE_LOT', 'NO_TAXABLE_EVENT', 'Sin efecto fiscal, salvo la comisión')
  const consumo = (tipoFiscal: string, g: number) => ({ loteAbiertoEn: '2024-01-01T00:00:00.000Z', cantidad: 0.001, costeEur: 10, ingresosEur: 10 + g, gananciaPerdidaEur: g, tipoFiscal })
  const efecto = (consumos: ReturnType<typeof consumo>[]) => ({ gananciaPerdidaEur: consumos.reduce((s, c) => s + c.gananciaPerdidaEur, 0), ingresosEur: 0, costeEur: 0, consumos, lotesNuevos: [], faltantes: [], errores: [] })

  it('comisión en el mismo activo: sale lo que llega más la comisión, como en un traspaso', () => {
    const r = construirResumen({ tipo: INTERNA, campos: { asset: 'BTC', amount: 0.4, fee_asset: 'BTC', fee_amount: 0.001 }, preview: null, calculando: false, saldo: 1 })
    expect(r.cartera.map(l => [l.etiqueta, l.valor])).toEqual([
      ['Sale', '−0,401 BTC'], ['Entra', '+0,4 BTC'], ['Comisión de red', '−0,001 BTC'], ['Saldo actual de BTC, tras la operación', '0,599 BTC'],
    ])
  })

  it('comisión en otro activo: se mueve la cantidad completa y la comisión sale en su activo', () => {
    const r = construirResumen({ tipo: INTERNA, campos: { asset: 'BTC', amount: 0.4, fee_asset: 'BNB', fee_amount: 0.01 }, preview: null, calculando: false, saldo: null })
    expect(r.cartera.map(l => [l.etiqueta, l.valor])).toEqual([['Sale', '−0,4 BTC'], ['Entra', '+0,4 BTC'], ['Comisión de red', '−0,01 BNB']])
  })

  it('muestra el efecto fiscal de la comisión que calcula el motor', () => {
    const p = preview({ efecto: efecto([consumo('NONE', 0), consumo('PERDIDA', -3)]) })
    const r = construirResumen({ tipo: INTERNA, campos: { asset: 'BTC', amount: 0.4, fee_asset: 'BNB', fee_amount: 0.01 }, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.titulo).toBe('Efecto fiscal de la comisión')
    expect(r.fiscal.valor).toContain('3')
    expect(r.fiscal.tono).toBe('negativo')
  })

  it('la comisión en otro activo es una línea principal; en el mismo activo, no', () => {
    const otro = construirResumen({ tipo: INTERNA, campos: { asset: 'BTC', amount: 0.4, fee_asset: 'BNB', fee_amount: 0.01 }, preview: null, calculando: false, saldo: null })
    expect(otro.cartera.find(l => l.etiqueta === 'Comisión de red')?.principal).toBe(true)
    const mismo = construirResumen({ tipo: INTERNA, campos: { asset: 'BTC', amount: 0.4, fee_asset: 'BTC', fee_amount: 0.001 }, preview: null, calculando: false, saldo: null })
    expect(mismo.cartera.find(l => l.etiqueta === 'Comisión de red')?.principal).toBeFalsy()
  })

  it('comisión en otro activo sin lotes: avisa del déficit y no habla de «Sumar al coste»', () => {
    const p = preview({ efecto: { ...efecto([consumo('NONE', 0)]), faltantes: [{ asset: 'BNB', cantidad: 0.002 }] } })
    const campos = { asset: 'BTC', amount: 0.4, fee_asset: 'BNB', fee_amount: 0.002 }
    const r = construirResumen({ tipo: INTERNA, campos, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.valor).toBeNull()
    expect(r.fiscal.detalle).not.toContain('se suma')
    expect(r.fiscal.detalle).toContain('0,002 BNB')
    expect(r.avisos.some(a => a.includes('0,002 BNB'))).toBe(true)
    expect(avisoSaldo({ tipo: INTERNA, campos, preview: p, saldo: null })).toContain('0,002 BNB')
  })

  it('comisión en otro activo con lotes en parte: muestra la cifra y avisa de lo que falta', () => {
    const p = preview({ efecto: { ...efecto([consumo('NONE', 0), consumo('PERDIDA', -1)]), faltantes: [{ asset: 'BNB', cantidad: 0.001 }] } })
    const r = construirResumen({ tipo: INTERNA, campos: { asset: 'BTC', amount: 0.4, fee_asset: 'BNB', fee_amount: 0.002 }, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.valor).toContain('1')
    expect(r.avisos.some(a => a.includes('0,001 BNB'))).toBe(true)
  })

  it('sin comisión sigue sin efecto fiscal', () => {
    const r = construirResumen({ tipo: INTERNA, campos: { asset: 'BTC', amount: 0.4 }, preview: null, calculando: false, saldo: null })
    expect(r.fiscal).toMatchObject({ titulo: 'Efecto fiscal', valor: null })
  })
})

// Saldo insuficiente junto al campo (#551): avisa pero no bloquea. Datos sintéticos.
describe('avisoSaldo (#551)', () => {
  const efecto = (faltantes: { asset: string; cantidad: number }[]) => ({ gananciaPerdidaEur: 0, ingresosEur: 0, costeEur: 0, consumos: [], lotesNuevos: [], faltantes, errores: [] })
  it('sin simulación compara con el saldo actual, comisión incluida', () => {
    expect(avisoSaldo({ tipo: VENTA, campos: { asset: 'BTC', amount: 3 }, preview: null, saldo: 2 })).toMatch(/^Supera tu saldo actual: faltan 1 BTC\. Puedes guardarla igualmente/)
    expect(avisoSaldo({ tipo: VENTA, campos: { asset: 'BTC', amount: 1 }, preview: null, saldo: 2 })).toBeNull()
  })
  it('con simulación manda el motor en la fecha: sin faltantes no avisa aunque hoy no haya saldo', () => {
    expect(avisoSaldo({ tipo: VENTA, campos: { asset: 'BTC', amount: 3 }, preview: preview({ efecto: efecto([]) }), saldo: 0 })).toBeNull()
    expect(avisoSaldo({ tipo: VENTA, campos: { asset: 'BTC', amount: 3 }, preview: preview({ efecto: efecto([{ asset: 'BTC', cantidad: 0.5 }]) }), saldo: 9 }))
      .toMatch(/^En esa fecha faltan 0,5 BTC en esta wallet/)
  })
  it('una entrada no avisa', () => {
    expect(avisoSaldo({ tipo: tipo('BUY_FIAT', 'OPEN_LOT', 'NO_TAXABLE_EVENT'), campos: { asset: 'BTC', amount: 3 }, preview: null, saldo: 0 })).toBeNull()
  })
})

describe('construirResumen: euros del precio del día (#551)', () => {
  it('una venta sin importe escrito muestra los euros que da el motor', () => {
    const p = preview({ efecto: { gananciaPerdidaEur: 10, ingresosEur: 724.4, costeEur: 714.4, consumos: [], lotesNuevos: [], faltantes: [], errores: [] } })
    const r = construirResumen({ tipo: VENTA, campos: { asset: 'ETH', amount: 0.5 }, preview: p, calculando: false, saldo: null })
    expect(r.cartera.map(l => l.etiqueta)).toEqual(['Sale', 'Entra'])
    expect(r.cartera[1].valor).toContain('724,40')
  })
})

// Devolución de margen con intereses (#828). Datos sintéticos.
describe('construirResumen: devolución de margen (#828)', () => {
  const DEVOLUCION = tipo('MARGIN_REPAY', 'CLOSE_LOT', 'DEDUCTIBLE_EXPENSE', 'Intereses deducibles')
  const consumoFiscal = { loteAbiertoEn: '2024-01-01T00:00:00.000Z', cantidad: 1, costeEur: 60, ingresosEur: 100, gananciaPerdidaEur: 40, tipoFiscal: 'GAIN' }
  const efecto = (ingresosEur: number, g: number) => ({ gananciaPerdidaEur: g, ingresosEur, costeEur: 0, consumos: ingresosEur > 0 ? [consumoFiscal] : [], lotesNuevos: [], faltantes: [], errores: [] })

  it('el valor que se muestra es el de los intereses y no se llama comisión', () => {
    const r = construirResumen({ tipo: DEVOLUCION, campos: { asset: 'AAA', amount: 6 }, preview: preview({ efecto: efecto(100, 40) }), calculando: false, saldo: null })
    expect(r.fiscal.detalle).toContain('Los intereses son una transmisión: valen 100')
    expect(r.fiscal.detalle).not.toContain('comisión')
  })

  it('con intereses sin precio de mercado (valen 0 €) no dice que no los hay (#706)', () => {
    const consumos = [{ loteAbiertoEn: '2024-01-01T00:00:00.000Z', cantidad: 1, costeEur: 10, ingresosEur: 0, gananciaPerdidaEur: -10, tipoFiscal: 'LOSS' }]
    const p = preview({ efecto: { ...efecto(0, -10), consumos } })
    const r = construirResumen({ tipo: DEVOLUCION, campos: { asset: 'AAA', amount: 6 }, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.detalle).not.toContain('Sin intereses')
    expect(r.fiscal.detalle).toContain('Los intereses son una transmisión')
  })

  it('sin intereses dice que no hay efecto fiscal', () => {
    const r = construirResumen({ tipo: DEVOLUCION, campos: { asset: 'AAA', amount: 5 }, preview: preview({ efecto: efecto(0, 0) }), calculando: false, saldo: null })
    expect(r.fiscal.detalle).toContain('Sin intereses')
  })

  // Intereses sin lotes en la wallet (#847): ni «Sin intereses» ni «Se calculará al guardar».
  const faltan = (efectoDeficit: 'sin_computar' | 'coste_cero') => [{ asset: 'AAA', cantidad: 101, sinEfecto: 100, efecto: efectoDeficit }]
  it('sin lotes y con lotes parciales, dice que los intereses no computan y enlaza la opción', () => {
    const sinLotes = preview({ efecto: { ...efecto(0, 0), gananciaPerdidaEur: null, faltantes: faltan('sin_computar') } })
    const parciales = preview({ efecto: { ...efecto(0, 0), consumos: [{ ...consumoFiscal, tipoFiscal: 'NONE', gananciaPerdidaEur: 0 }], faltantes: faltan('sin_computar') } })
    for (const p of [sinLotes, parciales]) {
      const r = construirResumen({ tipo: DEVOLUCION, campos: { asset: 'AAA', amount: 101 }, preview: p, calculando: false, saldo: null })
      expect(r.fiscal.detalle).toContain('Los intereses no tienen lotes en esta wallet y no computan')
      expect(r.fiscal.detalle).not.toContain('Sin intereses')
      expect(r.fiscal.detalle).not.toContain('Se calculará al guardar')
    }
  })

  it('con la opción de coste 0, dice que los intereses computan con coste 0', () => {
    // Todo sin lote: el único consumo con efecto es la parte sin lote, con coste 0.
    const p = preview({ efecto: { ...efecto(100, 100), consumos: [{ ...consumoFiscal, costeEur: 0, gananciaPerdidaEur: 100, sinLote: true }], faltantes: faltan('coste_cero') } })
    const r = construirResumen({ tipo: DEVOLUCION, campos: { asset: 'AAA', amount: 101 }, preview: p, calculando: false, saldo: null })
    expect(r.fiscal.detalle).toContain('Los intereses no tienen lotes en esta wallet y computan con coste 0: valen 100')
    expect(r.fiscal.detalle).not.toContain('Parte de')
  })

  // Deuda 100, 100,5 en lotes y devolución de 101: 0,5 de intereses con lote y 0,5 sin él.
  const parcial = (efectoDeficit: 'sin_computar' | 'coste_cero') => {
    const conLote = { ...consumoFiscal, cantidad: 0.5, ingresosEur: 50, gananciaPerdidaEur: 20 }
    const sinLoteC = { ...consumoFiscal, cantidad: 0.5, costeEur: 0, ingresosEur: 50, gananciaPerdidaEur: 50, sinLote: true }
    const consumos = efectoDeficit === 'coste_cero' ? [conLote, sinLoteC] : [conLote]
    const ingresos = consumos.reduce((s, c) => s + c.ingresosEur, 0)
    const g = consumos.reduce((s, c) => s + c.gananciaPerdidaEur, 0)
    const p = preview({ efecto: { ...efecto(ingresos, g), consumos, faltantes: [{ asset: 'AAA', cantidad: 0.5, sinEfecto: 0, efecto: efectoDeficit }] } })
    return construirResumen({ tipo: DEVOLUCION, campos: { asset: 'AAA', amount: 101 }, preview: p, calculando: false, saldo: null })
  }
  it('si solo falta una parte de los intereses lo dice, en los dos modos', () => {
    const sinComputar = parcial('sin_computar')
    expect(sinComputar.fiscal.detalle).toContain('Parte de los intereses no tiene lotes en esta wallet y no computa')
    expect(sinComputar.fiscal.detalle).not.toContain('Los intereses no tienen lotes')
    expect(sinComputar.fiscal.valor).toContain('20')
    const costeCero = parcial('coste_cero')
    expect(costeCero.fiscal.detalle).toContain('Los intereses valen 100')
    expect(costeCero.fiscal.detalle).toContain('parte de ellos no tiene lotes en esta wallet y computa con coste 0')
    expect(costeCero.fiscal.detalle).not.toContain('Los intereses no tienen lotes')
  })
})
