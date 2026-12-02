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
  ultimaImportacion: '2026-01-10T10:00:00Z',
}]

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/imports', r => (r.request().method() === 'GET' ? r.fulfill({ json: [IMPORTACION] }) : r.abort()))
  await page.route('**/api/imports/cobertura', r => r.fulfill({ json: COBERTURA }))
})

test('el historial muestra nuevas, repetidas y avisos, y deshacer pide confirmación con recuentos', async ({ page }) => {
  await page.goto('/import')
  await expect(page.getByRole('heading', { level: 1, name: 'Importar' })).toBeVisible()
  const lista = page.getByText('sintetico-binance.csv').first()
  await expect(lista).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('10 operaciones nuevas')).toBeVisible()
  await expect(page.getByText('4 repetidas u omitidas')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Avisos de sintetico-binance.csv' })).toContainText('4 filas omitidas')
  await expect(page.getByRole('link', { name: 'Ver operaciones' })).toBeVisible()

  await page.getByRole('button', { name: 'Deshacer la importación de sintetico-binance.csv' }).click()
  const dialogo = page.getByRole('dialog', { name: 'Deshacer importación' })
  await expect(dialogo).toContainText('10 operaciones')
  await expect(dialogo.getByRole('button', { name: 'Deshacer y borrar 10 operaciones' })).toBeVisible()
  await dialogo.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialogo).toHaveCount(0)
})

test('la cobertura detalla cuentas y meses, y la guía lleva esquemas propios y es accesible', async ({ page }) => {
  await page.goto('/import')
  const cuentas = page.getByRole('list', { name: 'Cuentas de Binance' })
  await expect(cuentas).toContainText('Spot', { timeout: 15_000 })
  await expect(cuentas).toContainText('2 meses con actividad, 2 sin ella: feb 2025, mar 2025')
  await page.getByRole('button', { name: '¿Cómo exporto mi historial?' }).click()
  const guia = page.locator('#guia-exportar')
  await expect(guia.locator('svg[width="120"][aria-hidden="true"]')).toHaveCount(9)
  await expect(guia.locator('img')).toHaveCount(0)
  const r = await (await axeEstable(page)).withTags(WCAG).analyze()
  expect(r.violations).toEqual([])
})
