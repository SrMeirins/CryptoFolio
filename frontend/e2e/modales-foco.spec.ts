import { expect, test, type APIRequestContext, type Locator, type Page } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// Trampa de foco de los modales (#746): con cualquier diálogo, drawer o
// alertdialog abierto, 30 Tab y 30 Shift+Tab no sacan el foco, y el fondo queda
// inerte. Además, al pasar al paso «Detalles» de «Nueva operación» el foco va a
// su encabezado (no al primer campo: el combobox de activo abre su lista al
// enfocarse y tapa el formulario; decisión del #746), al volver a «Tipo» vuelve
// al buscador, y el cambio se anuncia en una región «status». Crea sus datos por API
// (una wallet y una compra de un activo inventado) y los borra al terminar.

const ACTIVO = 'E2EFOCO'
const ANIO = 2024
const PULSACIONES = 30

const WALLET = 'E2E foco modales'

/** Restos de una ejecución cortada: sin ellos, el alta de la wallet o de la compra chocaría (409). */
async function limpiarRestos(request: APIRequestContext) {
  const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
  if (lista.ok()) {
    for (const f of ((await lista.json()) as { transactions: { id: string }[] }).transactions) await borrarOperacion(request, f.id)
    await esperarRecalculo(request)
  }
  const wallets = await request.get('/api/wallets')
  if (wallets.ok()) {
    for (const w of (await wallets.json()) as { id: string; name: string }[]) {
      if (w.name === WALLET) await request.delete(`/api/wallets/${w.id}`)
    }
  }
}

async function crearEscenario(request: APIRequestContext) {
  await limpiarRestos(request)
  const wallet = await request.post('/api/wallets', { data: { name: WALLET, type: 'hardware' } })
  expect(wallet.ok()).toBe(true)
  const walletId = (await wallet.json() as { id: string }).id
  await registrarActivo(request, ACTIVO)
  // Una compra en un segundo ejercicio: el desplegable de Ejercicio de Exportar ofrece al menos dos.
  const previa = await request.post('/api/transactions/manual', {
    data: { operationType: 'BUY_FIAT', asset: ACTIVO, amount: 1, costAsset: 'EUR', costAmount: 50, pricePerUnit: 50, wallet_id: walletId, timestamp: `${ANIO - 1}-03-10T12:00:00.000Z` },
  })
  expect(previa.ok()).toBe(true)
  const compra = await request.post('/api/transactions/manual', {
    data: { operationType: 'BUY_FIAT', asset: ACTIVO, amount: 10, costAsset: 'EUR', costAmount: 1000, pricePerUnit: 100, wallet_id: walletId, timestamp: `${ANIO}-01-10T12:00:00.000Z` },
  })
  expect(compra.ok()).toBe(true)
  const txId = ((await compra.json()) as { id: string }).id
  await esperarRecalculo(request)
  return { walletId, txId }
}

async function limpiar(request: APIRequestContext, _walletId: string) {
  await limpiarRestos(request)
}

test.afterAll(async ({ request }) => { await limpiarRestos(request) })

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
  // El botón enfocado se desmonta: el foco pasa al encabezado del paso (sin abrir la lista del primer
  // combobox) y se anuncia el paso.
  await expect(dialogo.getByRole('status').filter({ hasText: 'Paso 2 de 2: Detalles' })).toBeAttached()
  await expect(dialogo.getByRole('heading', { name: 'Detalles de la operación' })).toBeFocused()
  await expect(dialogo.getByRole('listbox')).toHaveCount(0)
  await expect(dialogo.getByRole('button', { name: /Revisar y guardar/ })).toBeDisabled()
  await foco_dentro(page, dialogo)
  // Al volver a «Tipo», el foco vuelve al buscador.
  await dialogo.getByRole('button', { name: 'Atrás' }).click()
  await expect(dialogo.getByLabel('Buscar tipo de operación')).toBeFocused()
  await dialogo.getByRole('button', { name: /^Compra con EUR/ }).first().click()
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
  await alerta.getByRole('button', { name: 'Descartar la operación' }).focus()
  await foco_dentro(page, alerta)
})

test('Nueva operación: «Seguir editando» (clic o Escape) devuelve el foco a donde estaba', async ({ page }) => {
  await page.goto('/portfolio')
  await pulsarN(page)
  const dialogo = page.getByRole('dialog')
  await dialogo.getByRole('button', { name: /^Compra con EUR/ }).click()
  const cantidad = dialogo.getByLabel(/^Cantidad/).first()
  await cantidad.fill('1')
  for (const cerrar of ['clic', 'Escape'] as const) {
    await cantidad.focus()
    await page.keyboard.press('Escape')
    const alerta = page.getByRole('alertdialog')
    await expect(alerta).toBeVisible()
    if (cerrar === 'clic') await alerta.getByRole('button', { name: 'Seguir editando' }).click()
    else await page.keyboard.press('Escape')
    await expect(alerta).toHaveCount(0)
    await expect(cantidad).toBeFocused()
  }
})

test('Nueva operación: con la lista de activos abierta, la confirmación de descarte queda por encima', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/portfolio')
  await pulsarN(page)
  const dialogo = page.getByRole('dialog')
  await dialogo.getByRole('button', { name: /^Compra con EUR/ }).click()
  await dialogo.getByLabel(/^Cantidad/).first().fill('1')
  await dialogo.getByRole('combobox').first().click()
  await dialogo.getByRole('listbox').waitFor()
  await dialogo.getByRole('button', { name: 'Cerrar', exact: true }).click()
  const alerta = page.getByRole('alertdialog')
  await expect(alerta).toBeVisible()
  const boton = alerta.getByRole('button', { name: 'Descartar la operación' })
  const caja = await boton.boundingBox()
  expect(caja).not.toBeNull()
  const encima = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[role="alertdialog"]') !== null,
    { x: caja!.x + caja!.width / 2, y: caja!.y + caja!.height / 2 })
  expect(encima).toBe(true)
})

test('Fiscal: el desplegable de Ejercicio del diálogo de exportar se maneja con teclado y devuelve el foco', async ({ page, request }) => {
  const { walletId } = await crearEscenario(request)
  try {
    await page.goto(`/fiscal?anio=${ANIO}`)
    await page.getByRole('button', { name: 'Exportar' }).click()
    const dialogo = page.getByRole('dialog', { name: 'Exportar el ejercicio' })
    const disparador = dialogo.getByRole('button', { name: /Ejercicio/ })
    const antes = await disparador.textContent()
    await disparador.focus()
    await page.keyboard.press('Enter')
    const lista = page.getByRole('listbox')
    await expect(lista).toBeVisible()
    await expect(lista).toBeFocused()
    const opciones = await lista.getByRole('option').count()
    expect(opciones).toBeGreaterThanOrEqual(2)
    await page.keyboard.press('ArrowDown')
    await expect(lista).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await expect(disparador).toBeFocused()
    expect(await disparador.textContent()).not.toBe(antes)
  } finally { await limpiar(request, walletId) }
})

test('Fiscal: Tab y Shift+Tab con la lista de Ejercicio abierta la cierran y el foco queda en el disparador', async ({ page, request }) => {
  const { walletId } = await crearEscenario(request)
  try {
    await page.goto(`/fiscal?anio=${ANIO}`)
    await page.getByRole('button', { name: 'Exportar' }).click()
    const dialogo = page.getByRole('dialog', { name: 'Exportar el ejercicio' })
    const disparador = dialogo.getByRole('button', { name: /Ejercicio/ })
    for (const tecla of ['Tab', 'Shift+Tab']) {
      await disparador.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('listbox')).toBeFocused()
      await page.keyboard.press(tecla)
      await expect(page.getByRole('listbox')).toHaveCount(0)
      await expect(disparador).toBeFocused()
    }
    // Y el foco sigue dentro del diálogo al seguir tabulando.
    await foco_dentro(page, dialogo)
  } finally { await limpiar(request, walletId) }
})

test('Historial móvil: el selector de fechas de la hoja de filtros mantiene el foco y Escape lo cierra sin cerrar la hoja', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/history')
  await expect(page.getByRole('table')).toBeVisible()
  await page.getByRole('button', { name: /^Filtros(,|$)/ }).click()
  const hoja = page.getByRole('dialog')
  await expect(hoja).toBeVisible()
  const selector = hoja.locator('button[aria-expanded]:has(svg.lucide-calendar)').first()
  await selector.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-modal-portal]')
  await expect(popover).toBeVisible()
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-modal-portal]'))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)
  await expect(hoja).toBeVisible()
  await expect(selector).toBeFocused()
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
