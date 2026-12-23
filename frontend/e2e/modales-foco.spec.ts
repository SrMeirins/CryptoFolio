import { expect, test, type APIRequestContext, type Locator, type Page } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// Trampa de foco de los modales (#746): con cualquier diálogo, drawer o
// alertdialog abierto, 30 Tab y 30 Shift+Tab no sacan el foco, y el fondo queda
// inerte. Además, al cambiar de paso en «Nueva operación» el foco va al primer
// campo y el cambio se anuncia en una región «status». Crea sus datos por API
// (una wallet y una compra de un activo inventado) y los borra al terminar.

const ACTIVO = 'E2EFOCO'
const ANIO = 2024
const PULSACIONES = 30

async function crearEscenario(request: APIRequestContext) {
  const wallet = await request.post('/api/wallets', { data: { name: 'E2E foco modales', type: 'hardware' } })
  expect(wallet.ok()).toBe(true)
  const walletId = (await wallet.json() as { id: string }).id
  await registrarActivo(request, ACTIVO)
  const compra = await request.post('/api/transactions/manual', {
    data: { operationType: 'BUY_FIAT', asset: ACTIVO, amount: 10, costAsset: 'EUR', costAmount: 1000, pricePerUnit: 100, wallet_id: walletId, timestamp: `${ANIO}-01-10T12:00:00.000Z` },
  })
  expect(compra.ok()).toBe(true)
  const txId = ((await compra.json()) as { id: string }).id
  await esperarRecalculo(request)
  return { walletId, txId }
}

async function limpiar(request: APIRequestContext, walletId: string) {
  const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
  const filas = ((await lista.json()) as { transactions: { id: string }[] }).transactions
  for (const f of filas) await borrarOperacion(request, f.id)
  await esperarRecalculo(request)
  await request.delete(`/api/wallets/${walletId}`)
}

/** Pulsa Tab (o Shift+Tab) varias veces y comprueba que el foco sigue dentro del diálogo y que el fondo es inerte. */
async function foco_dentro(page: Page, dialogo: Locator) {
  for (const tecla of ['Tab', 'Shift+Tab']) {
    for (let i = 0; i < PULSACIONES; i++) {
      await page.keyboard.press(tecla)
      const dentro = await dialogo.evaluate(d => d.contains(document.activeElement) && document.activeElement !== document.body)
      expect(dentro, `${tecla} nº ${i + 1} saca el foco del diálogo`).toBe(true)
    }
  }
}

async function pulsarN(page: Page) {
  await expect(page.getByRole('button', { name: 'Nueva operación' }).first()).toBeVisible()
  await page.keyboard.press('n')
}

test('Nueva operación: paso 2 con «Revisar y guardar» deshabilitado atrapa el foco y lo coloca en el primer campo', async ({ page }) => {
  await page.goto('/portfolio')
  await pulsarN(page)
  const dialogo = page.getByRole('dialog')
  await expect(dialogo.getByLabel('Buscar tipo de operación')).toBeFocused()
  await foco_dentro(page, dialogo)

  await dialogo.getByRole('button', { name: /^Compra con EUR/ }).click()
  // El botón enfocado se desmonta: el foco pasa al primer campo del paso y se anuncia el paso.
  await expect(dialogo.getByRole('status').filter({ hasText: 'Paso 2 de 2: Detalles' })).toBeAttached()
  const enCampo = await dialogo.evaluate(d => {
    const a = document.activeElement
    return !!a && d.contains(a) && a !== document.body && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(a.tagName)
  })
  expect(enCampo).toBe(true)
  await expect(dialogo.getByRole('button', { name: /Revisar y guardar/ })).toBeDisabled()
  await foco_dentro(page, dialogo)
  // El fondo no se alcanza ni se ve para el lector.
  expect(await page.locator('nav').first().evaluate(n => !!n.closest('[inert]'))).toBe(true)
})

test('Nueva operación: la confirmación de descarte mantiene el foco en «Seguir editando» y «Descartar»', async ({ page }) => {
  await page.goto('/portfolio')
  await pulsarN(page)
  const dialogo = page.getByRole('dialog')
  await dialogo.getByRole('button', { name: /^Compra con EUR/ }).click()
  await dialogo.getByLabel(/^Cantidad/).first().fill('1')
  await page.keyboard.press('Escape')
  const alerta = page.getByRole('alertdialog')
  await expect(alerta).toBeVisible()
  await expect(alerta.getByRole('button', { name: 'Seguir editando' })).toBeFocused()
  await alerta.getByRole('button', { name: 'Descartar' }).focus()
  await foco_dentro(page, alerta)
})

test('Historial: el detalle de una operación (drawer) mantiene el foco dentro', async ({ page, request }) => {
  const { walletId, txId } = await crearEscenario(request)
  try {
    await page.goto(`/history?tx=${txId}`)
    const dialogo = page.getByRole('dialog')
    await expect(dialogo).toBeVisible()
    await foco_dentro(page, dialogo)
  } finally { await limpiar(request, walletId) }
})

test('Historial: la ayuda de atajos mantiene el foco dentro', async ({ page }) => {
  await page.goto('/history')
  await expect(page.getByRole('table')).toBeVisible()
  await page.getByRole('heading', { level: 1 }).first().click()
  await page.keyboard.press('Shift+?')
  const dialogo = page.getByRole('dialog', { name: 'Atajos de teclado' })
  await expect(dialogo).toBeVisible()
  await foco_dentro(page, dialogo)
})

test('Portfolio: el simulador de venta mantiene el foco dentro', async ({ page, request }) => {
  const { walletId } = await crearEscenario(request)
  try {
    await page.goto('/portfolio')
    await page.getByRole('radio', { name: 'Por activo' }).click()
    const boton = page.getByRole('button', { name: new RegExp(`^Simular venta de ${ACTIVO}`) }).first()
    await boton.waitFor({ timeout: 15_000 })
    await boton.click()
    const dialogo = page.getByRole('dialog')
    await expect(dialogo).toBeVisible()
    await foco_dentro(page, dialogo)
  } finally { await limpiar(request, walletId) }
})

test('Fiscal: el diálogo de exportar mantiene el foco dentro', async ({ page, request }) => {
  const { walletId } = await crearEscenario(request)
  try {
    await page.goto(`/fiscal?anio=${ANIO}`)
    await page.getByRole('button', { name: 'Exportar' }).click()
    const dialogo = page.getByRole('dialog', { name: 'Exportar el ejercicio' })
    await expect(dialogo).toBeVisible()
    await foco_dentro(page, dialogo)
  } finally { await limpiar(request, walletId) }
})

test('el menú de pantallas estrechas atrapa el foco', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/portfolio')
  await page.getByRole('button', { name: /menú/i }).first().click()
  const dialogo = page.getByRole('dialog', { name: 'Menú principal' })
  await expect(dialogo).toBeVisible()
  await foco_dentro(page, dialogo)
})
