import { expect, test, type Page } from './base'

// Título por pantalla y enlace «Saltar al contenido» (#748, WCAG 2.4.1 y 2.4.2).
// Solo lectura.

const soloLectura = (page: Page) => page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))

const RUTAS: Array<[string, string]> = [
  ['/', 'Dashboard · CryptoFolio'], ['/portfolio', 'Portfolio · CryptoFolio'],
  ['/fiscal', 'Fiscal · CryptoFolio'], ['/import', 'Importar · CryptoFolio'],
  ['/history', 'Historial · CryptoFolio'], ['/settings', 'Ajustes · CryptoFolio'],
]

for (const [ruta, titulo] of RUTAS) {
  test(`${ruta}: título «${titulo}»`, async ({ page }) => {
    await soloLectura(page)
    await page.goto(ruta)
    await expect(page).toHaveTitle(titulo)
  })
}

test('la primera parada de Tab es «Saltar al contenido» y lleva el foco a main', async ({ page }) => {
  await soloLectura(page)
  await page.goto('/portfolio')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.keyboard.press('Tab')
  const salto = page.getByRole('link', { name: 'Saltar al contenido' })
  await expect(salto).toBeFocused()
  await expect(salto).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('main#contenido')).toBeFocused()
  await expect(page).toHaveURL(/\/portfolio$/)
})

test('al navegar con el menú el foco pasa al h1 de la pantalla nueva', async ({ page }) => {
  await soloLectura(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.locator('aside').getByRole('link', { name: 'Historial' }).click()
  await expect(page).toHaveTitle('Historial · CryptoFolio')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
})

// Importación en curso (confirmación simulada con page.route, sin escribir en el backend):
// al salir de Importar el título restaurado no pisa el de la pantalla nueva.
const CSV = 'User ID,Time,Account,Operation,Coin,Change,Remark\n1,24-01-01 10:00:00,Spot,Buy,AAA,1,\n'
const PREVIEW = {
  validation: { valid: true, errors: [], warnings: [], info: [], detectedLanguage: 'en', unknownOperations: [], rowCount: 1, dateRange: { from: '2024-01-01', to: '2024-01-01' } },
  transactions: [{ operationType: 'BUY', timestamp: '2024-01-01T10:00:00.000Z', asset: 'AAA', amount: 1, amountNet: 1, costAsset: 'EUR', costAmount: 10, account: 'Spot', subTradeCount: 1, isNew: true, archivo: 0 }],
  duplicateCount: 0, newCount: 1, errors: [], unknownOperationSamples: {}, depositReviews: [], exchange: 'binance',
  archivos: [{ indice: 0, nombre: 'sintetico.csv', exchange: 'binance', reconocido: true, estado: 'listo', motivo: null, nuevas: 1, duplicadas: 0, repetidasEnLote: 0, rango: null }],
}

test('salir de una importación en curso deja el título de la pantalla nueva', async ({ page }) => {
  await soloLectura(page)
  await page.route('**/api/settings/pending-deposits', r => r.fulfill({ json: [] }))
  await page.route('**/api/imports/preview', r => r.fulfill({ json: PREVIEW }))
  await page.route('**/api/imports/confirm', () => new Promise(() => {}))
  await page.goto('/import')
  await page.locator('input[type="file"][accept=".csv"]').first().setInputFiles({ name: 'sintetico.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) })
  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  await expect(page).toHaveTitle(/Importando/)
  await page.locator('aside').getByRole('link', { name: 'Historial' }).click()
  await page.getByRole('dialog', { name: '¿Salir de la importación?' }).getByRole('button', { name: 'Salir sin ver el resultado' }).click()
  await expect(page).toHaveTitle('Historial · CryptoFolio')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
})

test('Ajustes: cambiar de pestaña no cambia el título ni mueve el foco', async ({ page }) => {
  await soloLectura(page)
  await page.goto('/settings')
  await expect(page).toHaveTitle('Ajustes · CryptoFolio')
  const pestana = page.getByRole('tab', { name: /Datos/ })
  await pestana.click()
  await expect(page).toHaveURL(/tab=datos/)
  await expect(page).toHaveTitle('Ajustes · CryptoFolio')
  await expect(pestana).toBeFocused()
})

test('Historial con ?tx= abierto: título de Historial y el foco queda en el diálogo', async ({ page }) => {
  await soloLectura(page)
  await page.goto('/history')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Ver detalle' }).first().click()
  const dialogo = page.getByRole('dialog')
  await expect(dialogo).toBeVisible()
  await expect(page).toHaveURL(/\/history\?.*tx=/)
  await expect(page).toHaveTitle('Historial · CryptoFolio')
  await expect(dialogo.getByRole('button', { name: 'Cerrar' }).first()).toBeFocused()
})
