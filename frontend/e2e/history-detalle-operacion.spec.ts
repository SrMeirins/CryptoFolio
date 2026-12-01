import { expect, test, type Page } from './base'
import { axeEstable } from './axe'

// Detalle de una operación (#556): cabecera, diagrama de flujo FIFO recorrible
// con teclado y con alternativa en texto, cálculo fiscal que cuadra y axe con
// todo desplegado en ambos temas. El detalle se sirve con page.route (datos
// sintéticos): no depende de lo que haya en el backend ni escribe nada.

const TX = '00000000-0000-4000-8000-000000000556'
const BUY = '00000000-0000-4000-8000-000000000001'
const LOT = '00000000-0000-4000-8000-0000000000a1'
const NEW_LOT = '00000000-0000-4000-8000-0000000000b1'
const WD = '00000000-0000-4000-8000-000000000002'
const FEE1 = '00000000-0000-4000-8000-000000000003'
const FEE2 = '00000000-0000-4000-8000-000000000004'

const transaction = {
  id: TX, operation_type: 'SELL_CRYPTO', timestamp: '2026-02-10T10:00:00.000Z',
  asset: 'AAA', amount: '0.5', amount_net: '0.5', cost_asset: 'BBB', cost_amount: '20', price_per_unit: '40',
  fee_asset: 'BBB', fee_amount: '0.02', wallet_id: '00000000-0000-4000-8000-0000000000c1', wallet_name: 'Exchange X',
  wallet_color: '#3366ff', wallet_kind: 'exchange', account: 'Exchange X', notes: null, manually_added: false,
  original_import: null, created_at: '2026-02-10T10:00:00.000Z', destination_wallet_id: null, destination_wallet_name: null,
  destination_wallet_color: null, linked_tx_id: null, linked_tx_timestamp: null, linked_tx_operation_type: null,
  linked_tx_amount: null, linked_tx_asset: null, import_id: null, import_filename: null, tx_hash: null,
  grouped_fees: [], fee_parent_id: null, value_eur: 1000, value_source: 'fifo', fee_value_eur: 1, fee_value_source: 'fifo', usd_per_eur: 1.1,
}

const detalle = {
  transaction,
  fifo: {
    consumed: [{
      id: 'c1', lot_id: LOT, asset: 'AAA', wallet_name: 'Exchange X', opened_at: '2025-03-01T10:00:00.000Z',
      origin: { id: BUY, operation_type: 'BUY', timestamp: '2025-03-01T10:00:00.000Z' },
      quantity: 0.5, cost_eur: 601, proceeds_eur: 999, gain_loss_eur: 398, fiscal_event_type: 'GAIN', role: 'permuta', destination_name: null,
      lot: {
        quantity_original: 1, quantity_remaining: 0.48,
        // Cadena real del lote (#556): compra en otra wallet y traspaso a Exchange X.
        chain: [
          { lot_id: 'l0', wallet_name: 'Fría', quantity: 1, transaction_id: BUY, operation_type: 'BUY', timestamp: '2025-03-01T10:00:00.000Z' },
          { lot_id: LOT, wallet_name: 'Exchange X', quantity: 1, transaction_id: WD, operation_type: 'WITHDRAW', timestamp: '2025-06-01T10:00:00.000Z' },
        ],
        consumed_by: [
          { transaction_id: FEE1, operation_type: 'WITHDRAW', timestamp: '2025-09-01T10:00:00.000Z', quantity: 0.01, gain_loss_eur: 2, fiscal_event_type: 'GAIN', role: 'comision_red', destination_name: 'Fría', tx_wallet_name: 'Binance Y' },
          { transaction_id: FEE2, operation_type: 'WITHDRAW', timestamp: '2025-10-01T10:00:00.000Z', quantity: 0.01, gain_loss_eur: -1, fiscal_event_type: 'LOSS', role: 'comision_red', destination_name: 'Fría', tx_wallet_name: 'Binance Y' },
          { transaction_id: TX, operation_type: 'SELL_CRYPTO', timestamp: '2026-02-10T10:00:00.000Z', quantity: 0.5, gain_loss_eur: 398, fiscal_event_type: 'GAIN', role: 'permuta', destination_name: null },
        ],
      },
    }],
    totals: { cost_eur: 601, proceeds_eur: 999, gain_loss_eur: 398 },
    opened: [{
      id: NEW_LOT, asset: 'BBB', wallet_name: 'Exchange X', opened_at: '2026-02-10T10:00:00.000Z', is_closed: false,
      quantity_original: 19.98, quantity_remaining: 19.98, price_per_unit_eur: 50, fee_eur: 0, source: null, consumed_by: [],
      chain: [{ lot_id: NEW_LOT, wallet_name: 'Exchange X', quantity: 19.98, transaction_id: TX, operation_type: 'SELL_CRYPTO', timestamp: '2026-02-10T10:00:00.000Z' }],
    }],
  },
  origin: { import: null, source_rows: 0, original_rows: null },
  onchain: { tx_hash: null, address: null, network: null, tx_url: null, address_url: null },
  fiscal_years: [2026],
  // Lotes lógicos (#556): el de AAA (comprado en Fría y traspasado a Exchange X) y el nuevo de BBB.
  lots: [
    {
      root_lot_id: 'l0', lot_ids: ['l0', LOT], asset: 'AAA', acquired_at: '2025-03-01T10:00:00.000Z',
      origin: { transaction_id: BUY, operation_type: 'BUY', timestamp: '2025-03-01T10:00:00.000Z', wallet_name: 'Fría' },
      quantity: 1, remaining_by_wallet: [{ wallet_name: 'Exchange X', quantity: 0.48 }], remaining: 0.48, used: 0.52,
      route: [
        { transaction_id: BUY, operation_type: 'BUY', timestamp: '2025-03-01T10:00:00.000Z', kind: 'origen', from_wallet: null, to_wallet: 'Fría', quantity: 1 },
        { transaction_id: WD, operation_type: 'WITHDRAW', timestamp: '2025-06-01T10:00:00.000Z', kind: 'traspaso', from_wallet: 'Fría', to_wallet: 'Exchange X', quantity: 1 },
      ],
      uses: [
        { transaction_id: FEE1, operation_type: 'WITHDRAW', tx_asset: 'AAA', timestamp: '2025-09-01T10:00:00.000Z', tx_wallet_name: 'Binance Y', quantity: 0.01, gain_loss_eur: 2, fiscal_event_type: 'GAIN', role: 'comision_red', destination_name: 'Fría' },
        { transaction_id: FEE2, operation_type: 'WITHDRAW', tx_asset: 'AAA', timestamp: '2025-10-01T10:00:00.000Z', tx_wallet_name: 'Binance Y', quantity: 0.01, gain_loss_eur: -1, fiscal_event_type: 'LOSS', role: 'comision_red', destination_name: 'Fría' },
        { transaction_id: TX, operation_type: 'SELL_CRYPTO', tx_asset: 'AAA', timestamp: '2026-02-10T10:00:00.000Z', tx_wallet_name: 'Exchange X', quantity: 0.5, gain_loss_eur: 398, fiscal_event_type: 'GAIN', role: 'permuta', destination_name: null },
      ],
      consistent: true,
    },
    {
      root_lot_id: NEW_LOT, lot_ids: [NEW_LOT], asset: 'BBB', acquired_at: '2026-02-10T10:00:00.000Z',
      origin: { transaction_id: TX, operation_type: 'SELL_CRYPTO', timestamp: '2026-02-10T10:00:00.000Z', wallet_name: 'Exchange X' },
      quantity: 19.98, remaining_by_wallet: [{ wallet_name: 'Exchange X', quantity: 19.98 }], remaining: 19.98, used: 0,
      route: [{ transaction_id: TX, operation_type: 'SELL_CRYPTO', timestamp: '2026-02-10T10:00:00.000Z', kind: 'origen', from_wallet: null, to_wallet: 'Exchange X', quantity: 19.98 }],
      uses: [], consistent: true,
    },
  ],
  fiscal: [{
    consumption_id: 'c1', asset: 'AAA', quantity: 0.5, acquired_at: '2025-03-01',
    transmission_eur: 1000, transmission_fees_eur: 1, acquisition_eur: 600, acquisition_fees_eur: 1, gain_loss_eur: 398,
  }],
}

async function abrir(page: Page, theme: 'dark' | 'light') {
  await page.route(`**/api/v1/transactions/${TX}/detalle`, route => route.fulfill({ json: detalle }))
  await page.emulateMedia({ colorScheme: theme })
  await page.goto(`/history?tx=${TX}`)
  await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme)
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Flujo FIFO' })).toBeVisible()
  return dialog
}

test('cabecera: resultado protagonista, ruta sin cuenta repetida, frase, cifras y barra de unidades (#556)', async ({ page }) => {
  const dialog = await abrir(page, 'dark')
  const resumen = dialog.getByRole('region', { name: 'Resumen de la operación' })
  await expect(resumen).toContainText('Ganancia patrimonial')
  await expect(resumen).toContainText('+398,00')
  await expect(resumen).not.toContainText('Exchange X · Exchange X')
  await expect(resumen).toContainText('Cambiaste 0,5 AAA por 20 BBB en Exchange X.')
  const cifras = resumen.getByRole('group', { name: 'Cifras de la operación' })
  await expect(cifras).toContainText('Valor de la operación')
  await expect(cifras).not.toContainText('No aplica')
  // La relación entre las cifras va en la ayuda de la cifra protagonista.
  await resumen.getByRole('button', { name: 'Ganancia patrimonial' }).hover()
  await expect(page.getByRole('tooltip')).toContainText('Resultado = valor transmitido')
  // Cada concepto lleva su ayuda.
  await cifras.getByRole('button', { name: 'Coste de adquisición' }).hover()
  await expect(page.getByRole('tooltip')).toContainText('Lo que costaron en su día')
  await expect(resumen.getByRole('img', { name: /^Entran 19,98 BBB/ })).toBeVisible()
  await expect(resumen.getByRole('img', { name: /^Qué pasa con las 0,5 AAA que salen: 0,5 entregadas en la permuta \(con efecto fiscal\)/ })).toBeVisible()
})

test('cálculo fiscal: la suma del desglose coincide con el resultado (#556)', async ({ page }) => {
  const dialog = await abrir(page, 'dark')
  const calculo = dialog.locator('section', { has: page.getByRole('heading', { name: 'Cálculo fiscal' }) })
  const cifra = async (t: string) => {
    const txt = (await calculo.locator('dl > div').filter({ has: page.locator('dt', { hasText: t }) }).locator('dd').last().textContent()) ?? ''
    return Number(txt.replace(/[^\d,-]/g, '').replace(',', '.'))
  }
  const resultado = await cifra('Resultado')
  const suma = await cifra('Valor de transmisión') - await cifra('Gastos de transmisión') - await cifra('Valor de adquisición') - await cifra('Gastos de adquisición')
  expect(resultado).toBeCloseTo(398, 2)
  expect(suma).toBeCloseTo(resultado, 2)
  await expect(calculo).not.toContainText('no cuadra')
})

test('diagrama FIFO: alternativa en texto y recorrido con teclado (#556)', async ({ page }) => {
  const dialog = await abrir(page, 'dark')
  const figura = dialog.getByRole('figure')
  await expect(figura).toHaveAccessibleName('Salen 0,5 AAA de 1 lote, entregados en la permuta. Entran 19,98 BBB en un lote nuevo en Exchange X.')

  // Con el tabulador se recorre en orden de lectura: la tarjeta del lote de origen y la del destino.
  const vidaOrigen = figura.getByRole('button', { name: /^Compra del 01 mar 25, 0,5 AAA en .*\(0,5 entregadas, con efecto fiscal; resultado \+398,00.*\)\. Ver en Vida del lote$/ })
  const vidaDestino = figura.getByRole('button', { name: /^Ver el lote: lote nuevo en Exchange X/ })
  await vidaOrigen.focus()
  await page.keyboard.press('Tab')
  await expect(vidaDestino).toBeFocused()
  // Las cintas se dibujan entre las dos columnas, una por enlace.
  await expect(figura.locator('svg[data-cintas] > path')).toHaveCount(1)
  // Escape con una ayuda abierta la cierra a ella sola, no el panel (WCAG 1.4.13).
  const ayuda = dialog.getByRole('button', { name: 'Ayuda: Flujo FIFO' })
  await ayuda.focus()
  await expect(page.getByRole('tooltip')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toBeHidden()
  await expect(dialog).toBeVisible()
  await vidaDestino.focus()
  // Enter lleva el foco a la vida de ese lote, en el mismo panel.
  await page.keyboard.press('Enter')
  await expect(dialog.locator(`[data-lot-ids~="${NEW_LOT}"]`)).toBeFocused()
})

test('vida del lote: una tarjeta por compra con su recorrido y las comisiones de red como usos (#556)', async ({ page }) => {
  const dialog = await abrir(page, 'dark')
  const lote = dialog.locator('[data-lot-ids~="l0"]')
  await expect(lote.getByRole('heading', { name: 'Compra del 01 mar 25' })).toBeVisible()
  await expect(lote).toContainText('Ahora en')
  await expect(lote.getByRole('listitem').filter({ hasText: 'Exchange X' }).first()).toContainText('0,48 AAA')
  const recorrido = lote.getByRole('list', { name: 'Recorrido del lote' })
  await expect(recorrido).toContainText('abre el lote en Fría')
  await expect(recorrido).toContainText('traspasa 1 de Fría a Exchange X')
  // Las dos comisiones de red, en una sola línea desplegable con su total.
  const resumen = lote.getByText('2 comisiones de red · 0,02 AAA')
  const lista = lote.getByRole('list', { name: 'Comisiones de red pagadas con este lote' })
  await expect(lista).toBeHidden()
  await resumen.click()
  await expect(lista).toBeVisible()
  await expect(lote).toContainText('aunque los envíos salieron de Binance Y')
  await expect(lote).toContainText('52 % usado')
})

// Traspaso del ejemplo del autor (#556): compra de 100 XYZ en A y, el mismo
// día, traspaso de todo a B, que el motor parte en dos lotes de 98 y 2.
const TRASPASO = '00000000-0000-4000-8000-000000000557'
const traspaso = {
  transaction: { ...transaction, id: TRASPASO, operation_type: 'WITHDRAW', asset: 'XYZ', amount: '100', amount_net: '100',
    cost_asset: null, cost_amount: null, price_per_unit: null, fee_asset: null, fee_amount: null, fee_value_eur: null, fee_value_source: null,
    wallet_name: 'Wallet A', account: null, destination_wallet_id: '00000000-0000-4000-8000-0000000000d1', destination_wallet_name: 'Wallet B',
    value_eur: 100, value_source: 'estimado' },
  fifo: {
    consumed: [98, 2].map((q, i) => ({
      id: `t${i}`, lot_id: 'raiz', asset: 'XYZ', wallet_name: 'Wallet A', opened_at: '2026-03-01T09:00:00.000Z',
      origin: { id: BUY, operation_type: 'BUY', timestamp: '2026-03-01T09:00:00.000Z' },
      quantity: q, cost_eur: q, proceeds_eur: q, gain_loss_eur: 0, fiscal_event_type: 'NONE', role: 'traslado', destination_name: 'Wallet B',
      lot: { quantity_original: 100, quantity_remaining: 0, chain: [], consumed_by: [] },
    })),
    totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 },
    opened: [98, 2].map((q, i) => ({
      id: `hijo${i}`, asset: 'XYZ', wallet_name: 'Wallet B', opened_at: '2026-03-01T09:00:00.000Z', is_closed: false,
      quantity_original: q, quantity_remaining: q, price_per_unit_eur: 1, fee_eur: 0,
      source: { id: BUY, operation_type: 'BUY', timestamp: '2026-03-01T09:00:00.000Z' }, chain: [], consumed_by: [],
    })),
  },
  origin: { import: null, source_rows: 0, original_rows: null },
  onchain: { tx_hash: null, address: null, network: null, tx_url: null, address_url: null },
  fiscal_years: [], fiscal: [],
  lots: [{
    root_lot_id: 'raiz', lot_ids: ['raiz', 'hijo0', 'hijo1'], asset: 'XYZ', acquired_at: '2026-03-01T09:00:00.000Z',
    origin: { transaction_id: BUY, operation_type: 'BUY', timestamp: '2026-03-01T09:00:00.000Z', wallet_name: 'Wallet A' },
    quantity: 100, remaining_by_wallet: [{ wallet_name: 'Wallet B', quantity: 100 }], remaining: 100, used: 0,
    route: [
      { transaction_id: BUY, operation_type: 'BUY', timestamp: '2026-03-01T09:00:00.000Z', kind: 'origen', from_wallet: null, to_wallet: 'Wallet A', quantity: 100 },
      { transaction_id: TRASPASO, operation_type: 'WITHDRAW', timestamp: '2026-03-01T12:00:00.000Z', kind: 'traspaso', from_wallet: 'Wallet A', to_wallet: 'Wallet B', quantity: 100 },
    ],
    uses: [], consistent: true,
  }],
}

test('traspaso de una compra entera: un solo lote, sin usar y con el traspaso en el recorrido (#556)', async ({ page }) => {
  await page.route(`**/api/v1/transactions/${TRASPASO}/detalle`, route => route.fulfill({ json: traspaso }))
  await page.goto(`/history?tx=${TRASPASO}`)
  const dialog = page.getByRole('dialog')
  const vida = dialog.locator('section', { has: page.getByRole('heading', { name: 'Vida del lote' }) })
  await expect(vida.locator('[data-lot-ids]')).toHaveCount(1)
  await expect(vida).toContainText('Ahora en')
  await expect(vida).toContainText('100 XYZ')
  await expect(vida).toContainText('Sin usar 100 de 100')
  await expect(vida).toContainText('0 % usado')
  await expect(vida).toContainText('Ninguno: un traspaso no usa el lote')
  await expect(vida).not.toContainText('Usado por completo')
  await expect(vida).not.toContainText('Sin usar 98 de 98')
  await expect(vida.getByText('Esta operación', { exact: true })).toHaveCount(1)
  await expect(vida).toContainText('Esta operación: traspasa 100')
  await expect(vida.getByRole('list', { name: 'Recorrido del lote' })).toContainText('traspasa 100 de Wallet A a Wallet B')
  // Un solo botón «Ver la vida» para el lote lógico, aunque el motor lo parta en dos lotes hijos.
  const figura = dialog.getByRole('figure')
  await expect(figura.getByRole('button', { name: /Vida del lote$/ })).toHaveCount(1)
  await figura.getByRole('button', { name: /^Compra del 01 mar 26, 100 XYZ en Wallet A/ }).click()
  await expect(vida.locator('[data-lot-ids~="hijo0"]')).toBeFocused()
})

for (const theme of ['dark', 'light'] as const) {
  test(`detalle desplegado sin violaciones WCAG 2.2 AA (tema ${theme}) (#556)`, async ({ page }) => {
    const dialog = await abrir(page, theme)
    await dialog.getByText('Identificador, archivo de origen y datos on-chain').click()
    await dialog.getByText('2 comisiones de red · 0,02 AAA').click()
    await expect(dialog.getByRole('button', { name: 'Copiar ID' })).toBeVisible()
    const { violations } = await (await axeEstable(page)).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include('[role="dialog"]').analyze()
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([])
  })
}

test('detalle en móvil: apilado, sin cintas, sin desborde y sin violaciones WCAG 2.2 AA (#556)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const dialog = await abrir(page, 'light')
  const figura = dialog.getByRole('figure')
  await expect(figura.locator('svg[data-cintas]')).toBeHidden()
  await dialog.getByText('2 comisiones de red · 0,02 AAA').click()
  const desborda = await dialog.evaluate(d => [...d.querySelectorAll<HTMLElement>('.overflow-y-auto')].some(e => e.scrollWidth > e.clientWidth))
  expect(desborda).toBe(false)
  const { violations } = await (await axeEstable(page)).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include('[role="dialog"]').analyze()
  expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([])
})
