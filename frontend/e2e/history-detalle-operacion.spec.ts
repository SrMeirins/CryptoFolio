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
  await expect(dialog.getByRole('heading', { name: 'Flujo FIFO (EUR, como Fiscal)' })).toBeVisible()
  return dialog
}

test('cabecera: cifra, ruta sin cuenta repetida, frase y tira (#556)', async ({ page }) => {
  const dialog = await abrir(page, 'dark')
  const resumen = dialog.getByRole('region', { name: 'Resumen de la operación' })
  await expect(resumen).toContainText('Valor de la operación')
  await expect(resumen).not.toContainText('Exchange X · Exchange X')
  await expect(resumen).toContainText('Cambiaste 0,5 AAA por 20 BBB en Exchange X.')
  const cifras = resumen.getByRole('group', { name: 'Cifras de la operación' })
  await expect(cifras).toContainText('+398,00')
  await expect(cifras).toContainText('Resultado = valor transmitido')
  // Cada concepto lleva su ayuda.
  await cifras.getByRole('button', { name: 'Coste de adquisición' }).hover()
  await expect(page.getByRole('tooltip')).toContainText('Lo que costaron en su día')
})

test('cálculo fiscal: la suma del desglose coincide con el resultado (#556)', async ({ page }) => {
  const dialog = await abrir(page, 'dark')
  const calculo = dialog.locator('section', { has: page.getByRole('heading', { name: 'Cálculo fiscal' }) })
  const cifra = async (t: string) => {
    const txt = (await calculo.locator('dl > div').filter({ has: page.locator('dt', { hasText: t }) }).locator('dd').textContent()) ?? ''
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

  // Con el tabulador se recorre en orden de lectura: lote de origen, su vida y el lote de destino.
  const origen = figura.getByRole('button', { name: /^Compra · / })
  const vidaOrigen = figura.getByRole('button', { name: /^Ver la vida de este lote: 0,5 AAA adquiridos/ })
  const vidaDestino = figura.getByRole('button', { name: /^Ver la vida de este lote: lote nuevo en Exchange X/ })
  await origen.focus()
  await page.keyboard.press('Tab')
  await expect(vidaOrigen).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(vidaDestino).toBeFocused()
  // Enter lleva el foco a la vida de ese lote, en el mismo panel.
  await page.keyboard.press('Enter')
  await expect(dialog.locator(`#vida-lote-${NEW_LOT}`)).toBeFocused()
})

test('vida del lote: fecha de adquisición, cadena real y comisiones de red agrupadas (#556)', async ({ page }) => {
  const dialog = await abrir(page, 'dark')
  const lote = dialog.locator(`#vida-lote-${LOT}`)
  await expect(lote).toContainText(/Lote adquirido el 01 mar 25 · Compra/)
  const recorrido = lote.getByRole('list', { name: 'Recorrido del lote' })
  await expect(recorrido).toContainText('abre el lote en Fría')
  await expect(recorrido).toContainText('lo traspasa a Exchange X')
  // Las dos comisiones de red, en una sola línea desplegable con su total.
  const resumen = lote.getByText('2 comisiones de red · 0,02 AAA')
  await expect(resumen).toBeVisible()
  const lista = lote.getByRole('list', { name: 'Comisiones de red pagadas con este lote' })
  await expect(lista).toBeHidden()
  await resumen.click()
  await expect(lista).toBeVisible()
  await expect(lote).toContainText('aunque los envíos salieron de Binance Y')
})

for (const theme of ['dark', 'light'] as const) {
  test(`detalle desplegado sin violaciones WCAG 2.2 AA (tema ${theme}) (#556)`, async ({ page }) => {
    const dialog = await abrir(page, theme)
    await dialog.getByText('Cómo actúa el FIFO en esta operación').click()
    await dialog.getByText('Identificador, archivo de origen y datos on-chain').click()
    await dialog.getByText('2 comisiones de red · 0,02 AAA').click()
    await expect(dialog.getByRole('button', { name: 'Copiar ID' })).toBeVisible()
    const { violations } = await (await axeEstable(page)).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include('[role="dialog"]').analyze()
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([])
  })
}
