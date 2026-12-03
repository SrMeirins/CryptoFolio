import { expect, test } from '@playwright/test'
import { axeEstable } from './axe'

// Historial y guía de Importar (#549). Las importaciones y la cobertura son
// sintéticas (page.route); cualquier escritura se bloquea.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const IMPORTACION = {
  id: '11111111-1111-4111-8111-111111111111', filename: 'sintetico-binance.csv', imported_at: '2026-01-10T10:00:00Z', exchange: 'binance',
  row_count: 14, skipped_count: 4, transaction_count: '10', date_from: '2025-01-05T00:00:00Z', date_to: '2025-06-30T00:00:00Z',
  buy_count: '6', sell_count: '4', withdraw_count: '0', deposit_count: '0', desfase_horas: 0, tipo: 'transacciones',
}
const COBERTURA = [{
  exchange: 'binance', desde: '2025-01-05', hasta: '2025-06-30', tramos: [], huecos: [], pendiente: null,
  meses: [{ mes: '2025-01', n: 5 }, { mes: '2025-04', n: 5 }], retiradas: null,
  cuentas: [{ cuenta: 'Spot', desde: '2025-01', hasta: '2025-04', transacciones: 10, meses: [{ mes: '2025-01', n: 5 }, { mes: '2025-04', n: 5 }] }],
  ultimaImportacion: new Date().toISOString(),
}]

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/imports', r => (r.request().method() === 'GET' ? r.fulfill({ json: [IMPORTACION] }) : r.abort()))
  await page.route('**/api/imports/cobertura', r => r.fulfill({ json: COBERTURA }))
})

test('el historial lista fecha, fichero, nuevas y repetidas; el detalle trae avisos y deshacer pide confirmación con recuentos', async ({ page }) => {
  await page.goto('/import')
  await expect(page.getByRole('heading', { level: 1, name: 'Importar' })).toBeVisible()
  const fila = page.getByRole('button', { name: /^sintetico-binance\.csv, importado el / })
  await expect(fila).toBeVisible({ timeout: 15_000 })
  await expect(fila).toContainText('10')
  await expect(fila).toContainText('4')
  await fila.click()
  await expect(page.getByRole('list', { name: 'Avisos de sintetico-binance.csv' })).toContainText('4 filas omitidas')
  await expect(page.getByRole('link', { name: 'Ver operaciones' })).toBeVisible()

  await page.getByRole('button', { name: 'Deshacer la importación de sintetico-binance.csv' }).click()
  const dialogo = page.getByRole('dialog', { name: 'Deshacer importación' })
  await expect(dialogo).toContainText('10 operaciones')
  await expect(dialogo.getByRole('button', { name: 'Deshacer y borrar 10 operaciones' })).toBeVisible()
  await dialogo.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialogo).toHaveCount(0)
})

test('la cobertura da el estado y la rejilla de meses, el detalle trae las cuentas y la guía se despliega por exchange', async ({ page }) => {
  await page.goto('/import')
  await expect(page.getByText('Al día')).toBeVisible({ timeout: 15_000 })
  const rejilla = page.getByRole('table', { name: 'Cobertura de Binance por mes' })
  await expect(rejilla).toBeVisible()
  await expect(rejilla.getByText('ene 2025: con operaciones')).toBeAttached()
  await expect(rejilla.getByText('feb 2025: cubierto, sin operaciones')).toBeAttached()
  await page.getByRole('button', { name: 'Ver detalle' }).click()
  await expect(page.getByRole('list', { name: 'Cuentas de Binance' })).toContainText('Spot')

  const guia = page.locator('#guia-exportar')
  await expect(guia.locator('svg[width="120"]')).toHaveCount(0)
  await guia.getByRole('button', { name: 'Binance' }).click()
  await expect(guia.locator('svg[width="120"]')).toHaveCount(9)
  await guia.getByRole('button', { name: 'Bitvavo' }).click()
  await expect(guia.locator('svg[width="120"]')).toHaveCount(4)
  await expect(guia.locator('img')).toHaveCount(0)
  const r = await (await axeEstable(page)).withTags(WCAG).analyze()
  expect(r.violations).toEqual([])
})
