import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { TransactionDetail } from '../../../api/portfolio'
import { makeTx } from '../../../test/fixtures/transaction'
import { DetailBody } from './DetailBody'

// Render estático del contenido del panel de detalle (#373), con datos sintéticos.
function detail(overrides: Partial<TransactionDetail> = {}): TransactionDetail {
  return {
    transaction: makeTx({ operation_type: 'SELL', asset: 'BTC', value_eur: 300, value_source: 'fifo' }),
    fifo: { consumed: [], totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 }, opened: [] },
    origin: { import: null, source_rows: 0, original_rows: null },
    onchain: { tx_hash: null, address: null, network: null, tx_url: null, address_url: null },
    fiscal_years: [],
    fiscal: [],
    lots: [],
    ...overrides,
  }
}

const render = (d: TransactionDetail) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><DetailBody data={d} currency="EUR" onOpen={() => {}} /></MemoryRouter>
  </QueryClientProvider>,
)

const consumo = {
  id: 'c1', lot_id: 'l1', asset: 'BTC', wallet_name: 'Exchange', opened_at: '2025-03-01T10:00:00.000Z',
  origin: { id: 'buy-1', operation_type: 'BUY', timestamp: '2025-03-01T10:00:00.000Z' },
  quantity: 0.01, cost_eur: 200, proceeds_eur: 300, gain_loss_eur: 100, fiscal_event_type: 'GAIN' as const,
  role: 'venta' as const, destination_name: null,
  lot: { quantity_original: 0.02, quantity_remaining: 0.01, chain: [
    { lot_id: 'l1', wallet_name: 'Exchange', quantity: 0.02, transaction_id: 'buy-1', operation_type: 'BUY', timestamp: '2025-03-01T10:00:00.000Z' },
  ], consumed_by: [
    { transaction_id: '00000000-0000-0000-0000-000000000001', operation_type: 'SELL', timestamp: '2026-01-15T10:30:00.000Z', quantity: 0.01, fiscal_event_type: 'GAIN' as const, role: 'venta' as const, destination_name: null },
  ] },
}

describe('DetailBody — trazabilidad FIFO (#373)', () => {
  it('una venta muestra los lotes que consume y los totales con su G/P', () => {
    const html = render(detail({ fifo: { consumed: [consumo], totals: { cost_eur: 200, proceeds_eur: 300, gain_loss_eur: 100 }, opened: [] } }))
    expect(html).toContain('Salen de')
    expect(html).toContain('Salen 0,01 BTC de 1 lote, vendidos.')
    expect(html).toContain('0,01 vendidas')
    expect(html).toContain('Con efecto fiscal')
    expect(html).toContain('+100,00')
  })

  it('una transferencia sin efecto fiscal no muestra G/P ni totales', () => {
    const html = render(detail({ fifo: { consumed: [{ ...consumo, fiscal_event_type: 'NONE', gain_loss_eur: null, role: 'traslado', destination_name: 'Fría' }], totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 }, opened: [] } }))
    expect(html).toContain('0,01 a Fría')
    expect(html).toContain('Sin efecto fiscal')
    expect(html).not.toContain('Cálculo fiscal')
  })

  it('una compra muestra el lote que abre y quién lo consumió', () => {
    const html = render(detail({ fifo: { consumed: [], totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 }, opened: [{
      id: 'l1', asset: 'BTC', wallet_name: 'Exchange', opened_at: '2025-03-01T10:00:00.000Z', is_closed: false,
      quantity_original: 0.02, quantity_remaining: 0.01, price_per_unit_eur: 20000, fee_eur: 0,
      source: null, chain: [],
      consumed_by: [{ transaction_id: 'sell-1', operation_type: 'SELL', timestamp: '2026-01-15T10:30:00.000Z', quantity: 0.01, proceeds_eur: 300, gain_loss_eur: 100, fiscal_event_type: 'GAIN', role: 'venta', destination_name: null }],
    }] } }))
    expect(html).toContain('Van a')
    expect(html).toContain('Lote nuevo en Exchange')
    expect(html).toContain('aria-label="Ver el lote: lote nuevo en Exchange (0,02 BTC), en Vida del lote"')
    expect(html).not.toContain('origen de las unidades')
  })
})

// Retiro con comisión de red en el mismo activo (#405), datos sintéticos.
describe('DetailBody — papel de cada consumo y lotes trasladados (#405)', () => {
  const traslado = { ...consumo, fiscal_event_type: 'NONE' as const, gain_loss_eur: 0, role: 'traslado' as const, destination_name: 'Fría' }
  const comision = { ...consumo, id: 'c2', quantity: 1, cost_eur: 0.93, proceeds_eur: 0.934, gain_loss_eur: 0.004, role: 'comision_red' as const, destination_name: 'Fría' }
  const lote = (id: string, qty: number) => ({
    id, asset: 'BTC', wallet_name: 'Fría', opened_at: '2025-03-01T10:00:00.000Z', is_closed: false,
    quantity_original: qty, quantity_remaining: qty, price_per_unit_eur: 1, fee_eur: 0,
    source: { id: `buy-${id}`, operation_type: 'BUY', timestamp: '2025-03-01T10:00:00.000Z' },
    chain: [
      { lot_id: `src-${id}`, wallet_name: 'Exchange', quantity: qty, transaction_id: `buy-${id}`, operation_type: 'BUY', timestamp: '2025-03-01T10:00:00.000Z' },
      { lot_id: id, wallet_name: 'Fría', quantity: qty, transaction_id: '00000000-0000-0000-0000-000000000001', operation_type: 'WITHDRAW', timestamp: '2026-01-15T10:30:00.000Z' },
    ],
    consumed_by: [],
  })
  const html = () => render(detail({ fifo: {
    consumed: [comision, traslado], totals: { cost_eur: 0.93, proceeds_eur: 0.934, gain_loss_eur: 0.004 },
    opened: [lote('a', 9), lote('b', 5)],
  } }))

  it('separa la comisión de red del traslado y dice qué tiene efecto fiscal', () => {
    const h = html()
    expect(h).toContain('Comisión de red')
    expect(h).toContain('Traslado a Fría')
    expect(h).toContain('comisión de red')
  })

  it('una ganancia de 0,004 € no se redondea a 0,00 €', () => {
    expect(html()).toMatch(/\+0,004/)
    expect(html()).not.toContain('+0,00 €')
  })

  it('con varios lotes trasladados dice cuántos y enlaza a su vida', () => {
    const h = html()
    expect(h).toContain('Con la fecha y el coste de su compra · 2 lotes')
    expect(h).toContain('aria-label="Ver estos lotes: traslado a Fría (14 BTC), en Vida del lote"')
  })

  it('cada parte va a su destino con una cinta y un chip con su texto', () => {
    const h = html()
    expect(h).toContain('data-flow-src="l1"')
    expect(h).toContain('data-flow-dst="traslado-Fría-BTC"')
    expect(h).toContain('data-flow-dst="salida-comision_red-BTC"')
    expect(h).toContain('1 comisión de red')
    expect(h).toContain('(con efecto fiscal)')
  })
})

describe('DetailBody — origen, on-chain y enlaces (#373)', () => {
  it('una manual indica que no procede de ningún archivo', () => {
    const html = render(detail({ transaction: makeTx({ manually_added: true }) }))
    expect(html).toContain('Añadida manualmente')
  })

  it('indica el archivo y cuántas filas agrupa, con el nombre como texto literal', () => {
    const html = render(detail({ origin: {
      import: { id: 'imp-1', filename: '<img src=x>.csv', exchange: 'binance', imported_at: '2026-01-20T10:00:00.000Z' },
      source_rows: 3, original_rows: null,
    } }))
    expect(html).toContain('href="/history?importacion=imp-1"')
    expect(html).toContain('Agrupa 3 filas del archivo.')
    expect(html).toContain('&lt;img src=x&gt;.csv')
    expect(html).not.toContain('<img src=x>')
  })

  const IMPORT = { id: 'imp-1', filename: 'orden.csv', exchange: 'binance', imported_at: '2026-01-20T10:00:00.000Z' }

  it('importada antes de #374: recuento y cómo completar las filas', () => {
    const html = render(detail({ origin: { import: IMPORT, source_rows: 2, original_rows: null } }))
    expect(html).toContain('vuelve a importar este archivo para verlas')
    expect(html).not.toContain('<table')
  })

  it('filas originales (#374): tabla sin columnas vacías y el texto como literal', () => {
    const html = render(detail({ origin: { import: IMPORT, source_rows: 2, original_rows: {
      columns: ['Time', 'Operation', 'Change', 'Remark'],
      rows: [['2024-02-01 10:00:00', 'Transaction Buy', '40', '<b>fill</b>'], ['2024-02-01 10:00:00', 'Transaction Buy', '60', '']],
    } } }))
    expect(html).toContain('<caption class="sr-only">Filas originales del archivo</caption>')
    expect(html).toContain('<th scope="col"')
    expect(html).toContain('&lt;b&gt;fill&lt;/b&gt;')
    expect(html).not.toContain('<b>fill</b>')
    expect(html).not.toContain('vuelve a importar')
    expect(html).not.toContain('Mostrar las')
  })

  it('con más de 5 filas muestra las primeras y un botón para el resto', () => {
    const rows = Array.from({ length: 7 }, (_, i) => ['t', String(i)])
    const html = render(detail({ origin: { import: IMPORT, source_rows: 7, original_rows: { columns: ['Time', 'Change'], rows } } }))
    expect(html.match(/<tr class="border-t/g)).toHaveLength(5)
    expect(html).toContain('Mostrar las 7 filas')
    expect(html).toContain('aria-expanded="false"')
  })

  it('el explorador abre en pestaña nueva sin referrer y lo anuncia', () => {
    const html = render(detail({ onchain: { tx_hash: 'abc', address: null, network: 'XRP', tx_url: 'https://explorer.example/tx/abc', address_url: null } }))
    expect(html).toContain('target="_blank" rel="noopener noreferrer"')
    expect(html).toContain('abre un sitio externo en una pestaña nueva')
  })

  it('sin hash ni dirección no hay sección on-chain', () => {
    expect(render(detail())).not.toContain('On-chain')
  })

  it('enlaza Fiscal de cada año con efecto fiscal y el activo en Portfolio', () => {
    const html = render(detail({ fiscal_years: [2025, 2026] }))
    expect(html).toContain('href="/fiscal?anio=2025&amp;vista=operaciones"')
    expect(html).toContain('href="/fiscal?anio=2026&amp;vista=operaciones"')
    expect(html).toContain('href="/portfolio?activo=BTC"')
  })
})

describe('DetailBody — comisiones (#371, #373)', () => {
  it('desglosa las comisiones agrupadas dentro de la lista de definiciones', () => {
    const html = render(detail({ transaction: makeTx({ operation_type: 'SELL', grouped_fees: [
      { id: 'f1', asset: 'BNB', amount: '0.01', value_eur: 3, value_source: 'fifo' },
    ] }) }))
    expect(html).toContain('<dt class="text-fg-subtle">Comisiones de esta operación</dt>')
    expect(html).toContain('0,01 BNB')
  })

  it('una comisión suelta enlaza con su operación', () => {
    const html = render(detail({ transaction: makeTx({ operation_type: 'FEE_EXCHANGE', fee_parent_id: 'abc-123' }) }))
    expect(html).toContain('Comisión de')
    expect(html).toContain('La compra o venta del mismo instante')
  })
})

describe('DetailBody — importada editada (#378)', () => {
  const original = {
    operation_type: 'SELL', timestamp: '2026-01-15T10:30:00.000Z', asset: '<b>BTC</b>', amount: 10, amount_net: 10,
    cost_asset: null, cost_amount: null, price_per_unit: null, fee_asset: null, fee_amount: null,
    wallet_id: '00000000-0000-0000-0000-000000000002', destination_wallet_id: null, destination_pending: false,
  }

  it('muestra los cambios y «Restaurar original», con los valores como texto literal', () => {
    const html = render(detail({ transaction: makeTx({ operation_type: 'SELL', asset: 'BTC', amount: '12', amount_net: '12', original_import: original }) }))
    expect(html).toContain('Editada a mano')
    expect(html).toContain('Cambios respecto a los valores importados')
    expect(html).toContain('Restaurar original')
    expect(html).toContain('&lt;b&gt;BTC&lt;/b&gt;')
    expect(html).not.toContain('<b>BTC</b>')
  })

  it('sin edición no hay sección', () => {
    expect(render(detail())).not.toContain('Editada a mano')
  })
})

// Rediseño del detalle (#556), con datos sintéticos.
describe('DetailBody — cabecera, flujo, cálculo fiscal y vida del lote (#556)', () => {
  const venta = makeTx({ operation_type: 'SELL', asset: 'AAA', amount: '0.5', amount_net: '0.5', cost_asset: 'EUR', cost_amount: '1000',
    wallet_name: 'Bitvavo', account: 'Bitvavo', value_eur: 1000, value_source: 'coste' })
  const fila = {
    consumption_id: 'c1', asset: 'AAA', quantity: 0.5, acquired_at: '2025-03-01',
    transmission_eur: 1000, transmission_fees_eur: 2, acquisition_eur: 600, acquisition_fees_eur: 1, gain_loss_eur: 397,
  }
  const html = () => render(detail({ transaction: venta, fiscal: [fila], fiscal_years: [2026],
    fifo: { consumed: [{ ...consumo, asset: 'AAA', quantity: 0.5, gain_loss_eur: 397 }], totals: { cost_eur: 601, proceeds_eur: 998, gain_loss_eur: 397 }, opened: [] } }))

  it('cabecera: cifra grande, ruta sin repetir la cuenta igual a la wallet y frase explicativa', () => {
    const h = html().replace(/\u00a0/g, ' ')
    expect(h).toContain('Valor de la operación')
    expect(h).toContain('1.000,00 €')
    expect(h).not.toContain('Bitvavo · Bitvavo')
    expect(h).toContain('Vendiste 0,5 AAA en Bitvavo por 1.000,00 €.')
  })

  it('una devolución de margen rotula el valor como «Total devuelto» (#828)', () => {
    const h = render(detail({ transaction: makeTx({ operation_type: 'MARGIN_REPAY', asset: 'AAA', amount: '6', amount_net: '6', value_eur: 600, value_source: 'estimado' }) }))
    expect(h).toContain('Total devuelto')
    expect(h).not.toContain('Valor de la operación')
  })

  it('la cuenta se muestra si es distinta de la wallet', () => {
    const h = render(detail({ transaction: makeTx({ wallet_name: 'Binance', account: 'Spot', destination_wallet_name: 'Fría' }) }))
    expect(h).toContain('Spot')
    expect(h).toContain('<span class="sr-only">a</span>')
  })

  it('cifra protagonista: el resultado de la venta, con las cifras que aplican y sin «No aplica»', () => {
    const h = html()
    expect(h).toContain('Ganancia patrimonial')
    expect(h).toMatch(/\+397,00\s€<span class="sr-only"> \(ganancia\)<\/span>/)
    expect(h).toContain('aria-label="Cifras de la operación"')
    for (const t of ['Valor de la operación', 'Coste de adquisición']) expect(h).toContain(t)
    expect(h).not.toContain('No aplica')
    expect(h).toContain('Fiscal 2026')
  })

  it('barra de unidades: lo vendido con efecto fiscal y su descripción en texto', () => {
    expect(html()).toMatch(/role="img" aria-label="Qué pasa con las 0,5 AAA que salen: 0,5 vendidas \(con efecto fiscal\)"/)
  })

  it('cálculo fiscal: transmisión, gastos, adquisición y gastos dan el resultado', () => {
    const h = html().replace(/\u00a0/g, ' ')
    expect(h).toContain('Cálculo fiscal')
    for (const t of ['Valor de transmisión', 'Gastos de transmisión', 'Valor de adquisición', 'Gastos de adquisición']) expect(h).toContain(t)
    expect(h).toContain('2,00 €')
    expect(h).toContain('600,00 €')
    expect(h).not.toContain('no cuadra')
  })

  it('cálculo fiscal de una donación con pérdida: el resultado lleva «no computa» y una nota (#708)', () => {
    const donacion = makeTx({ operation_type: 'GIFT_SENT', asset: 'AAA', amount: '0.5', amount_net: '0.5', wallet_name: 'Bitvavo', account: 'Bitvavo' })
    const nc = { ...fila, transmission_eur: 300, transmission_fees_eur: 0, acquisition_eur: 600, acquisition_fees_eur: 0, gain_loss_eur: -300, no_computable: true }
    const h = render(detail({ transaction: donacion, fiscal: [nc], fiscal_years: [2026],
      fifo: { consumed: [{ ...consumo, asset: 'AAA', quantity: 0.5, gain_loss_eur: -300, fiscal_event_type: 'NO_COMPUTABLE' }], totals: { cost_eur: 600, proceeds_eur: 300, gain_loss_eur: -300 }, opened: [] } }))
      .replace(/\u00a0/g, ' ')
    expect(h).toMatch(/-300,00 €<\/span> no computa/)
    expect(h).toContain('que en Fiscal no resta')
  })

  it('el diagrama es una figura con su alternativa en texto y botones en orden de lectura', () => {
    const h = html()
    expect(h).toMatch(/<figure[^>]*><figcaption[^>]*>Salen 0,5 AAA de 1 lote, vendidos\.<\/figcaption>/)
    expect(h.indexOf('Salen de')).toBeLessThan(h.indexOf('Van a'))
  })

  it('secciones con título legible y datos técnicos plegados', () => {
    const h = html()
    for (const t of ['Flujo FIFO', 'Cálculo fiscal', 'Ver también', 'Datos técnicos']) expect(h).toMatch(new RegExp(`<section aria-labelledby="([^"]+)"[^>]*>.*?<h3 id="\\1" class="text-sm font-semibold text-fg">${t}</h3>`))
    expect(h).toContain('aria-label="Ayuda: Flujo FIFO"')
    expect(h).toMatch(/<details[^>]*><summary[^>]*>Identificador, archivo de origen y datos on-chain<\/summary>/)
    expect(h).toContain('Copiar ID')
  })

  it('un nombre de wallet con HTML se pinta como texto', () => {
    const h = render(detail({ transaction: makeTx({ operation_type: 'DEPOSIT_CRYPTO', wallet_name: '<img src=x>' }) }))
    expect(h).toContain('&lt;img src=x&gt;')
    expect(h).not.toContain('<img src=x>')
  })
})

// Vida del lote (#556): un lote lógico por compra original, con datos sintéticos.
describe('DetailBody — vida del lote lógico (#556)', () => {
  const TX = '00000000-0000-0000-0000-000000000001'
  const fee = (n: number) => ({
    transaction_id: `w${n}`, operation_type: 'WITHDRAW', tx_asset: 'BTC', timestamp: `2026-0${n}-01T10:00:00.000Z`, tx_wallet_name: 'Bitvavo',
    quantity: 0.1, gain_loss_eur: 0.01, fiscal_event_type: 'GAIN' as const, role: 'comision_red' as const, destination_name: 'Fría',
  })
  // Compra de 100 en A y traspaso de todo a B (el motor lo parte en 98 y 2): una sola tarjeta, 0 % usado.
  const traspaso = {
    root_lot_id: 'r', lot_ids: ['r', 'h1', 'h2'], asset: 'XYZ', acquired_at: '2025-03-01T10:00:00.000Z',
    origin: { transaction_id: 'buy-1', operation_type: 'BUY', timestamp: '2025-03-01T10:00:00.000Z', wallet_name: 'A' },
    quantity: 100, remaining_by_wallet: [{ wallet_name: 'B', quantity: 100 }], remaining: 100, used: 0,
    route: [
      { transaction_id: 'buy-1', operation_type: 'BUY', timestamp: '2025-03-01T10:00:00.000Z', kind: 'origen' as const, from_wallet: null, to_wallet: 'A', quantity: 100 },
      { transaction_id: TX, operation_type: 'WITHDRAW', timestamp: '2025-03-01T12:00:00.000Z', kind: 'traspaso' as const, from_wallet: 'A', to_wallet: 'B', quantity: 100 },
    ],
    uses: [], consistent: true,
  }
  const html = (lots: TransactionDetail['lots']) => render(detail({ lots }))

  it('una tarjeta por compra original, sin el lote cerrado ni los hijos por separado', () => {
    const h = html([traspaso])
    expect(h.match(/id="vida-lote-/g)).toHaveLength(1)
    expect(h).toContain('data-lot-ids="r h1 h2"')
    expect(h).toContain('Compra del 01 mar 25')
    expect(h).not.toContain('Sin usar 98 de 98')
    expect(h).not.toContain('Sin usar 0 de 100')
  })

  it('el traspaso va al recorrido, una sola vez y con la cantidad sumada; no es un uso', () => {
    const h = html([traspaso])
    expect(h).toContain('abre el lote en A')
    expect(h.match(/text-brand-ink">Esta operación</g)).toHaveLength(1)
    expect(h).toContain('Esta operación: traspasa 100')
    expect(h).toContain('traspasa 100 de A a B')
    expect(h).toContain('Ninguno: un traspaso no usa el lote, solo lo cambia de sitio.')
    expect(h).toContain('Ahora en')
    expect(h).toMatch(/B<\/span><span[^>]*>100 XYZ</)
    expect(h).toContain('Sin usar 100 de 100')
    expect(h).toContain('0 % usado')
  })

  it('las comisiones de red son usos, agrupadas en una línea desplegable con quién las pagó', () => {
    const h = html([{ ...traspaso, remaining: 99.7, remaining_by_wallet: [{ wallet_name: 'B', quantity: 99.7 }], used: 0.3, uses: [fee(1), fee(2), fee(3)] }])
    expect(h).toMatch(/<details[^>]*><summary[^>]*>(<svg.*?<\/svg>)<span[^>]*>3 comisiones de red · 0,3 XYZ<\/span>/)
    expect(h).toContain('aunque los envíos salieron de Bitvavo')
    expect(h).toContain('&lt; 1 % usado')
  })

  it('avisa si adquirido no es sin usar más usado', () => {
    expect(html([{ ...traspaso, remaining: 90, consistent: false }])).toContain('Las cantidades no cuadran')
  })
})

describe('vínculo del traspaso (#693)', () => {
  const con = { id: 'salida-1', operation_type: 'WITHDRAW', timestamp: '2024-02-01T10:00:00Z', amount: 1, asset: 'BTC', wallet_name: 'Wallet A' }
  it('la llegada enlaza con su salida', () => {
    const html = render(detail({ transaction: makeTx({ operation_type: 'DEPOSIT_CRYPTO', asset: 'BTC', traspaso_salida_id: 'salida-1' }), traspaso: { rol: 'llegada', comision_implicita: 0, con } }))
    expect(html).toContain('Salida del traspaso')
    expect(html).toContain('Wallet A')
  })
  it('la salida enlaza con su llegada y muestra la comisión implícita', () => {
    const html = render(detail({ transaction: makeTx({ operation_type: 'WITHDRAW', asset: 'BTC', traspaso_llegada_id: 'd1' }), traspaso: { rol: 'salida', comision_implicita: 0.005, con: { ...con, id: 'd1', operation_type: 'DEPOSIT_CRYPTO' } } }))
    expect(html).toContain('Llegada del traspaso')
    expect(html).not.toContain('No llegaron')
  })
  it('sin traspaso no hay sección de vínculo', () => {
    expect(render(detail())).not.toContain('del traspaso')
  })
})

describe('DetailBody: operación valorada sin precio (#706)', () => {
  it('avisa con el activo cuando el último recálculo la valoró sin precio', () => {
    const html = render(detail({ sin_precio: ['BBB'] }))
    expect(html).toContain('data-notice="aviso"')
    expect(html).toMatch(/Sin precio de mercado de <span[^>]*>BBB<\/span>: esa parte se ha valorado a 0\s€/)
  })

  it('sin la marca no hay aviso', () => {
    expect(render(detail())).not.toContain('Sin precio de mercado')
  })
})

describe('DetailBody: lotes insuficientes (#709)', () => {
  const sinLote = { ...consumo, id: 'c2', lot_id: 'l2', quantity: 0.03, cost_eur: 0, gain_loss_eur: 900, sin_lote: true, origin: { id: 'v', operation_type: 'SELL', timestamp: '2026-01-15T10:30:00.000Z' } }

  it('avisa de lo que falta y, con la opción prudente, de que computa con coste 0', () => {
    expect(render(detail({ lotes_insuficientes: [{ asset: 'BBB', missing: 2, coste_cero: false, sin_computar: false }] }))).toMatch(/faltan <span[^>]*>2 BBB<\/span> en tu historial/)
    expect(render(detail({ lotes_insuficientes: [{ asset: 'BBB', missing: 2, coste_cero: true, sin_computar: false }] }))).toContain('Esa parte se ha computado con coste 0.')
    expect(render(detail())).not.toContain('Lotes insuficientes')
  })

  it('con la opción desactivada dice que esa parte no se ha computado, con enlace a Ajustes; en un traspaso no', () => {
    const venta = render(detail({ lotes_insuficientes: [{ asset: 'BBB', missing: 2, coste_cero: false, sin_computar: true }] }))
    expect(venta).toContain('Esa parte no se ha computado')
    expect(venta).toMatch(/href="\/settings\?tab=fiscal"[^>]*>Ajustes, sección Fiscal</)
    const traspaso = render(detail({ lotes_insuficientes: [{ asset: 'BBB', missing: 2, coste_cero: false, sin_computar: false }] }))
    expect(traspaso).not.toContain('computado')
  })

  it('en una devolución de margen separa el principal sin efecto de los intereses (#847)', () => {
    const repago = (coste_cero: boolean) => render(detail({
      transaction: { ...detail().transaction, operation_type: 'MARGIN_REPAY' },
      lotes_insuficientes: [{ asset: 'AAA', missing: 101, sin_efecto: 100, coste_cero, sin_computar: !coste_cero }],
    }))
    expect(repago(false)).toMatch(/faltan <span[^>]*>101 AAA<\/span> en tu historial \(100 del principal, sin efecto en Fiscal\)\. El resto no se ha computado/)
    expect(repago(true)).toContain('(100 del principal, sin efecto en Fiscal). El resto se ha computado con coste 0.')
    // Todo sin efecto (un traspaso): ni paréntesis ni «El resto».
    const traspaso = render(detail({ lotes_insuficientes: [{ asset: 'BBB', missing: 2, sin_efecto: 2, coste_cero: false, sin_computar: false }] }))
    expect(traspaso).not.toContain('sin efecto en Fiscal')
    expect(traspaso).not.toContain('El resto')
  })

  it('la parte sin lote no se presenta como una compra: sin fecha, sin botón a Vida del lote ni «FIFO global»', () => {
    const html = render(detail({
      fifo: { consumed: [sinLote], totals: { cost_eur: 0, proceeds_eur: 900, gain_loss_eur: 900 }, opened: [] },
      fiscal: [{ consumption_id: 'c2', asset: 'BTC', quantity: 0.03, acquired_at: null, transmission_eur: 900, transmission_fees_eur: 0, acquisition_eur: 0, acquisition_fees_eur: 0, gain_loss_eur: 900 }],
    }))
    expect(html).toContain('Sin lote registrado')
    expect(html).not.toContain('Lote adquirido el')
    expect(html).not.toContain('Ver en Vida del lote')
    expect(html).not.toContain('Repuesto por el FIFO global')
    expect(html).not.toContain('Invalid')
  })
})
