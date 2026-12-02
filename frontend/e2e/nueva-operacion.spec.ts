import { expect, test, type APIRequestContext, type Page } from './base'

// «Nueva operación» (#551): botón y atajo N, buscador de tipos, resumen en vivo
// con el efecto fiscal, saldo con «Máx.» y que lo estimado coincida con Fiscal
// tras guardar. Crea sus propios datos por API (una wallet y una compra de un
// activo inventado) y los borra al terminar: no depende del volumen del backend.

const ACTIVO = 'E2ENUEVAOP'
const ANIO = 2024

async function crearEscenario(request: APIRequestContext) {
  const wallet = await request.post('/api/wallets', { data: { name: 'E2E nueva operación', type: 'hardware' } })
  expect(wallet.ok()).toBe(true)
  const walletId = (await wallet.json() as { id: string }).id
  const compra = await request.post('/api/transactions/manual', {
    data: { operationType: 'BUY_FIAT', asset: ACTIVO, amount: 10, costAsset: 'EUR', costAmount: 1000, pricePerUnit: 100, wallet_id: walletId, timestamp: `${ANIO}-01-10T12:00:00.000Z` },
  })
  expect(compra.ok()).toBe(true)
  return walletId
}

/** Pulsa N cuando la barra ya está montada: antes de eso el atajo aún no está registrado. */
async function pulsarN(page: Page) {
  await expect(page.getByRole('button', { name: 'Nueva operación' }).first()).toBeVisible()
  await page.keyboard.press('n')
}

async function limpiar(request: APIRequestContext, walletId: string) {
  const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
  const filas = ((await lista.json()) as { transactions: { id: string }[] }).transactions
  for (const f of filas) await request.delete(`/api/transactions/${f.id}`)
  await request.delete(`/api/wallets/${walletId}`)
}

test('el botón de la barra y la tecla N abren «Nueva operación»', async ({ page }) => {
  await page.goto('/portfolio')
  await page.getByRole('button', { name: 'Nueva operación' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Nueva operación' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  await page.getByRole('heading', { level: 1 }).first().click()
  await pulsarN(page)
  await expect(dialog.getByRole('heading', { name: 'Nueva operación' })).toBeVisible()
})

test('paso 1: el buscador y los grupos filtran los tipos', async ({ page }) => {
  await page.goto('/portfolio')
  await pulsarN(page)
  const dialog = page.getByRole('dialog')
  const buscador = dialog.getByLabel('Buscar tipo de operación')
  await expect(buscador).toBeFocused()

  await buscador.fill('perdida')
  await expect(dialog.getByRole('button', { name: /Pérdida/ })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /Airdrop/ })).toHaveCount(0)

  await buscador.fill('zzzz')
  await expect(dialog.getByText(/Ningún tipo coincide/)).toBeVisible()

  await buscador.fill('')
  await dialog.getByRole('button', { name: 'Ventas', exact: true }).click()
  await expect(dialog.getByRole('button', { name: /Venta a EUR/ })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /Compra con EUR/ })).toHaveCount(0)

  // La compra pagada con cripto lleva el nombre fiscal unificado (#488).
  await dialog.getByRole('button', { name: 'Compras', exact: true }).click()
  await expect(dialog.getByRole('button', { name: /Compra con criptoactivo/ }).getByText('Permuta', { exact: true })).toBeVisible()
})

test('crear una venta: el efecto estimado coincide con el que da Fiscal tras guardar', async ({ page, request }) => {
  const walletId = await crearEscenario(request)
  try {
    await page.goto('/history')
    await pulsarN(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Buscar tipo de operación').fill('venta a eur')
    await page.keyboard.press('Enter')

    await dialog.getByLabel(/^Fecha y hora/).fill(`${ANIO}-06-10T12:00`)
    await dialog.getByLabel(/^Activo vendido/).fill(ACTIVO)
    await dialog.getByRole('button', { name: /^Wallet/ }).click()
    await page.getByRole('button', { name: /E2E nueva operación/ }).click()

    // Saldo de la wallet con «Máx.».
    await expect(dialog.getByText(/Saldo en la wallet/)).toContainText('10')
    await dialog.getByRole('button', { name: /Usar todo el saldo/ }).click()
    await expect(dialog.getByLabel(/^Cantidad vendida/)).toHaveValue('10')
    await dialog.getByLabel(/^Cantidad vendida/).fill('4')
    await dialog.getByLabel(/^EUR recibidos/).fill('800')

    // Resumen en vivo: 4 de 10 vendidas por 800 sobre un coste de 400 dan +400.
    const efecto = dialog.getByTestId('efecto-fiscal')
    await expect(efecto).toContainText('400,00', { timeout: 15_000 })
    await expect(dialog.getByText(/Saldo de E2ENUEVAOP tras la operación/)).toBeVisible()

    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    await expect(dialog.getByRole('button', { name: /Cerrar|Listo|Hecho/ }).first()).toBeVisible({ timeout: 30_000 })
    await page.keyboard.press('Escape')

    await page.setViewportSize({ width: 1680, height: 1050 })
    await page.goto(`/fiscal?vista=operaciones&anio=${ANIO}`)
    const tabla = page.getByRole('table', { name: `Operaciones con ganancia o pérdida patrimonial de ${ANIO}` })
    const fila = tabla.locator('tbody > tr').filter({ hasText: ACTIVO })
    await expect(fila).toContainText('+400,00', { timeout: 20_000 })
  } finally {
    await limpiar(request, walletId)
  }
})

test('el servidor rechaza una cantidad no positiva y un activo que no existe', async ({ request }) => {
  const sinActivo = await request.post('/api/transactions/manual', {
    data: { operationType: 'SELL_FIAT', asset: 'NOEXISTE9', amount: 1, costAsset: 'EUR', costAmount: 1, wallet_id: '00000000-0000-4000-8000-000000000000', timestamp: '2024-01-01T00:00:00.000Z' },
  })
  expect(sinActivo.status()).toBe(400)
  const negativa = await request.post('/api/transactions/manual', {
    data: { operationType: 'BUY_FIAT', asset: 'BTC', amount: -1, costAsset: 'EUR', costAmount: 1, wallet_id: '00000000-0000-4000-8000-000000000000', timestamp: '2024-01-01T00:00:00.000Z' },
  })
  expect(negativa.status()).toBe(400)
})
