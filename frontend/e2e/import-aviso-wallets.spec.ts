import { expect, test, type Page } from './base'

// Consejo de wallets en el paso «Subir» de Importar (#727). Solo lectura: las
// respuestas se sirven con page.route para no depender del volumen del backend.

const SISTEMA = { id: 's1', name: 'Binance Spot', type: 'exchange', is_system: true, is_default: true, color: '#F0B90B', notes: null, created_at: '2026-01-01T00:00:00.000Z', addresses: [] }
const PROPIA = { ...SISTEMA, id: 'p1', name: 'Ledger sintética', type: 'cold', is_system: false, is_default: false }
const IMPORTACION = { id: 'i1', filename: 'sintetico.csv', exchange: 'binance', imported_at: '2026-01-02T00:00:00.000Z', transaction_count: 1 }
const INICIAL = 'Configura tus wallets antes de importar'
const RETIROS = 'Hay retiros sin destino'
const CSV = 'User ID,Time,Account,Operation,Coin,Change,Remark\n1,24-01-01 10:00:00,Spot,Buy,AAA,1,\n'
const PREVIEW = {
  validation: { valid: true, errors: [], warnings: [], info: [], detectedLanguage: 'en', unknownOperations: [], rowCount: 1, dateRange: { from: '2024-01-01', to: '2024-01-01' } },
  transactions: [{ operationType: 'BUY', timestamp: '2024-01-01T10:00:00.000Z', asset: 'AAA', amount: 1, amountNet: 1, costAsset: 'EUR', costAmount: 10, account: 'Spot', subTradeCount: 1, isNew: true, archivo: 0 }],
  duplicateCount: 0, newCount: 1, errors: [], unknownOperationSamples: {}, depositReviews: [], exchange: 'binance',
  archivos: [{ indice: 0, nombre: 'sintetico.csv', exchange: 'binance', reconocido: true, estado: 'listo', motivo: null, nuevas: 1, duplicadas: 0, repetidasEnLote: 0, rango: null }],
}

async function sinAvisoPrevio(page: Page) {
  await page.addInitScript(() => { try { localStorage.removeItem('cflio_setup_seen') } catch { /* sin almacenamiento */ } })
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
}

async function abrirImportar(page: Page, o: { wallets: unknown[]; imports: unknown[]; retiros?: number }) {
  await sinAvisoPrevio(page)
  await page.route('**/api/wallets', r => r.fulfill({ json: o.wallets }))
  await page.route('**/api/imports', r => r.fulfill({ json: o.imports }))
  await page.route('**/api/transactions?*destination_pending=true*', r => r.fulfill({ json: { transactions: [], total: o.retiros ?? 0, flows: {}, limit: 1, offset: 0 } }))
  await page.route('**/api/settings/pending-deposits', r => r.fulfill({ json: [] }))
  await page.goto('/import')
  await expect(page.getByRole('heading', { name: 'Importar', level: 1 })).toBeVisible()
}

test('cartera vacía: el consejo aparece en Subir y enlaza a Wallets', async ({ page }) => {
  await abrirImportar(page, { wallets: [SISTEMA], imports: [] })
  await expect(page.getByText(INICIAL)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ir a Wallets' })).toHaveAttribute('href', '/settings?tab=wallets')
})

test('con importaciones y retiros sin destino sale el aviso de retiros, no el inicial', async ({ page }) => {
  await abrirImportar(page, { wallets: [SISTEMA], imports: [IMPORTACION], retiros: 2 })
  await expect(page.getByText(RETIROS)).toBeVisible()
  await expect(page.getByText(INICIAL)).toHaveCount(0)
})

test('con importaciones y sin retiros pendientes no sale ningún aviso', async ({ page }) => {
  await abrirImportar(page, { wallets: [SISTEMA], imports: [IMPORTACION], retiros: 0 })
  await expect(page.getByText('Aún no hay importaciones').or(page.getByText('sintetico.csv')).first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ir a Wallets' })).toHaveCount(0)
})

test('con wallets propias configuradas no aparece', async ({ page }) => {
  await abrirImportar(page, { wallets: [SISTEMA, PROPIA], imports: [] })
  await expect(page.getByRole('link', { name: 'Ir a Wallets' })).toHaveCount(0)
})

test('«Cerrar aviso» lo oculta y no vuelve al recargar', async ({ page }) => {
  await abrirImportar(page, { wallets: [SISTEMA], imports: [] })
  await expect(page.getByText(INICIAL)).toBeVisible()
  await page.getByRole('button', { name: 'Cerrar aviso' }).click()
  await expect(page.getByText(INICIAL)).toHaveCount(0)
  // El init script borra la marca en cada carga: se vuelve a poner para comprobar que se respeta.
  await page.evaluate(() => localStorage.setItem('cflio_setup_seen', 'true'))
  await page.addInitScript(() => { try { localStorage.setItem('cflio_setup_seen', 'true') } catch { /* sin almacenamiento */ } })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Importar', level: 1 })).toBeVisible()
  await expect(page.getByText(INICIAL)).toHaveCount(0)
})

test('no sale en la vista previa ni durante la importación', async ({ page }) => {
  await abrirImportar(page, { wallets: [SISTEMA], imports: [] })
  await page.route('**/api/imports/preview', r => r.fulfill({ json: PREVIEW }))
  await page.route('**/api/imports/confirm', () => new Promise(() => {}))
  await expect(page.getByText(INICIAL)).toBeVisible()
  await page.locator('input[type="file"][accept=".csv"]').first().setInputFiles({ name: 'sintetico.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) })
  const confirmar = page.getByRole('button', { name: 'Confirmar e importar' })
  await expect(confirmar).toBeVisible()
  await expect(page.getByText(INICIAL)).toHaveCount(0)
  await confirmar.click()
  await expect(page.getByRole('heading', { name: 'Importando', level: 1 })).toBeVisible()
  await expect(page.getByText(INICIAL)).toHaveCount(0)
})

// Caso de la cartera de demostración: sin wallets propias, con importaciones y un
// retiro sin destino asignado. Sale el aviso de retiros y nunca el inicial. Si la
// demo cambia y deja de tener retiros pendientes, no debe salir ninguno.
test('cartera de demostración: aviso de retiros solo si hay retiros sin destino, nunca el inicial', async ({ page }) => {
  await sinAvisoPrevio(page)
  const [pend] = await Promise.all([
    page.waitForResponse(r => r.url().includes('destination_pending=true')),
    page.goto('/import'),
  ])
  const total = ((await pend.json()) as { total: number }).total
  await expect(page.getByRole('heading', { name: 'Importar', level: 1 })).toBeVisible()
  await expect(page.getByText(INICIAL)).toHaveCount(0)
  await expect(page.getByText(RETIROS)).toHaveCount(total > 0 ? 1 : 0)
})
