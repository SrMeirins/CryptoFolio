import { expect, test, type Page } from './base'

// Consejo de wallets en el paso «Subir» de Importar (#727). Solo lectura: las
// respuestas se sirven con page.route para no depender del volumen del backend.

const SISTEMA = { id: 's1', name: 'Binance Spot', type: 'exchange', is_system: true, is_default: true, color: '#F0B90B', notes: null, created_at: '2026-01-01T00:00:00.000Z', addresses: [] }
const PROPIA = { ...SISTEMA, id: 'p1', name: 'Ledger sintética', type: 'cold', is_system: false, is_default: false }
const IMPORTACION = { id: 'i1', filename: 'sintetico.csv', exchange: 'binance', imported_at: '2026-01-02T00:00:00.000Z', transaction_count: 1 }
const AVISO = 'Configura tus wallets antes de importar'

async function abrirImportar(page: Page, wallets: unknown[], imports: unknown[]) {
  await page.addInitScript(() => { try { localStorage.removeItem('cflio_setup_seen') } catch { /* sin almacenamiento */ } })
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/wallets', r => r.fulfill({ json: wallets }))
  await page.route('**/api/imports', r => r.fulfill({ json: imports }))
  await page.goto('/import')
  await expect(page.getByRole('heading', { name: 'Importar', level: 1 })).toBeVisible()
}

test('cartera vacía: el consejo aparece en Subir y enlaza a Wallets', async ({ page }) => {
  await abrirImportar(page, [SISTEMA], [])
  await expect(page.getByText(AVISO)).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ir a Wallets' })).toHaveAttribute('href', '/settings?tab=wallets')
})

test('con importaciones previas el texto no dice «antes de importar»', async ({ page }) => {
  await abrirImportar(page, [SISTEMA], [IMPORTACION])
  await expect(page.getByText('Hay retiros sin destino')).toBeVisible()
  await expect(page.getByText(AVISO)).toHaveCount(0)
})

test('con wallets propias configuradas no aparece', async ({ page }) => {
  await abrirImportar(page, [SISTEMA, PROPIA], [])
  await expect(page.getByRole('link', { name: 'Ir a Wallets' })).toHaveCount(0)
})

test('cartera de demostración: no aparece el consejo inicial', async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.removeItem('cflio_setup_seen') } catch { /* sin almacenamiento */ } })
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.goto('/import')
  await expect(page.getByRole('heading', { name: 'Importar', level: 1 })).toBeVisible()
  await expect(page.getByText(AVISO)).toHaveCount(0)
})
