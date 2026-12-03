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

test('el historial dice exchange, fecha, nuevas y repetidas; el detalle explica las repetidas y deshacer pide confirmación con recuentos', async ({ page }) => {
  await page.goto('/import')
  await expect(page.getByRole('heading', { level: 1, name: 'Importar' })).toBeVisible()
  await expect(page.getByText('1 archivo importado, 10 operaciones en tu historial')).toBeVisible({ timeout: 15_000 })
  const fila = page.getByRole('button', { name: /^sintetico-binance\.csv\s*,\s*Binance · importado el 10 ene 2026\s*,\s*10 nuevas\s*,\s*4 repetidas/ })
  await expect(fila).toBeVisible()
  await fila.click()
  await expect(page.getByText('4 filas no crearon operación')).toBeVisible()
  await expect(page.getByText('del 5 ene 2025 al 30 jun 2025')).toBeVisible()
  await expect(page.getByText('6 compras y 4 ventas')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ver operaciones' })).toBeVisible()

  await page.getByRole('button', { name: 'Deshacer importación de sintetico-binance.csv' }).click()
  const dialogo = page.getByRole('dialog', { name: 'Deshacer importación' })
  await expect(dialogo).toContainText('10 operaciones')
  await expect(dialogo.getByRole('button', { name: 'Deshacer y borrar 10 operaciones' })).toBeVisible()
  await dialogo.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialogo).toHaveCount(0)
})

test('tras deshacer se avisa de lo borrado; sin importaciones, el historial lo dice', async ({ page }) => {
  let borrada = false
  await page.route(`**/api/imports/${IMPORTACION.id}`, r => {
    if (r.request().method() !== 'DELETE') return r.abort()
    borrada = true
    return r.fulfill({ json: { success: true } })
  })
  await page.route('**/api/imports', r => (r.request().method() === 'GET' ? r.fulfill({ json: borrada ? [] : [IMPORTACION] }) : r.abort()))
  await page.goto('/import')
  await page.getByRole('button', { name: /^sintetico-binance\.csv/ }).click({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Deshacer importación de sintetico-binance.csv' }).click()
  await page.getByRole('dialog', { name: 'Deshacer importación' }).getByRole('button', { name: 'Deshacer y borrar 10 operaciones' }).click()
  await expect(page.getByText('Importación deshecha')).toBeVisible()
  await expect(page.getByText('Se borraron 10 operaciones de «sintetico-binance.csv».')).toBeVisible()
  await expect(page.getByText('Aún no has importado ningún archivo')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Historial de importaciones' })).toBeFocused()
})

test('los textos informativos de Importar no bajan de 14 px', async ({ page }) => {
  await page.goto('/import')
  await expect(page.getByRole('button', { name: /^sintetico-binance\.csv/ })).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: /^sintetico-binance\.csv/ }).click()
  await page.getByRole('button', { name: 'Ver detalle' }).click()
  await page.locator('#guia-exportar').getByRole('button', { name: 'Binance' }).click()
  const pequenos = await page.locator('main').evaluate(main => {
    const fuera: string[] = []
    for (const el of main.querySelectorAll<HTMLElement>('*')) {
      const texto = [...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent?.trim()).join('').trim()
      // Iconos con texto (letra de la insignia del exchange, «?» de la ayuda) no cuentan: van con aria-hidden o nombre propio.
      if (!texto || texto.length < 2 || el.closest('[aria-hidden="true"]') || el.getBoundingClientRect().width === 0) continue
      if (parseFloat(getComputedStyle(el).fontSize) < 14) fuera.push(texto)
    }
    return fuera
  })
  expect(pequenos).toEqual([])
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
