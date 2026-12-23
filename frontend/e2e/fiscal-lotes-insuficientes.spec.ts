import type { APIRequestContext, Page } from '@playwright/test'
import { expect, test } from './base'
import { axeEstable } from './axe'
import { borrarOperacion, esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// Ventas con lotes insuficientes (#709): una venta mayor que lo registrado
// avisa en Fiscal, en la campana y en su detalle. Datos sintéticos creados por
// API y borrados al terminar. El interruptor de Ajustes se prueba con el
// guardado y el recálculo interceptados: cambiaría las cifras de otros specs.
//
// Se recibe 1 unidad y se venden 3 el mismo día: el activo no queda en cartera
// en ningún cierre y no afecta a la preparación del P&L diario (#334).

const ACTIVO = 'E2EDEFICIT'
const ANIO = 2024
const WALLET = 'E2E lotes insuficientes 709'
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/** Borra las operaciones y la wallet del spec, también las que dejara una ejecución interrumpida. */
async function limpiar(request: APIRequestContext) {
  const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
  if (lista.ok()) {
    for (const f of ((await lista.json()) as { transactions: { id: string }[] }).transactions) await borrarOperacion(request, f.id)
  }
  await esperarRecalculo(request)
  const wallets = await request.get('/api/wallets')
  if (wallets.ok()) {
    for (const w of ((await wallets.json()) as { id: string; name: string }[]).filter(x => x.name === WALLET)) await request.delete(`/api/wallets/${w.id}`)
  }
}

test.describe('venta sin saldo suficiente (#709)', () => {
  test.beforeEach(async ({ request }) => limpiar(request))
  test.afterEach(async ({ request }) => limpiar(request))

  test('avisa en Fiscal con enlace a Historial, en el detalle y en la campana', async ({ page, request }) => {
    test.setTimeout(90_000)
    const wallet = await request.post('/api/wallets', { data: { name: WALLET, type: 'hardware' } })
    expect(wallet.ok()).toBe(true)
    const walletId = (await wallet.json() as { id: string }).id
    const alta = async (data: Record<string, unknown>) => {
      await registrarActivo(request, ACTIVO)
      const r = await request.post('/api/transactions/manual', { data: { asset: ACTIVO, wallet_id: walletId, ...data } })
      expect(r.ok(), await r.text()).toBe(true)
    }
    await alta({ operationType: 'STAKING_REWARD', amount: 1, pricePerUnit: 10, timestamp: `${ANIO}-06-15T12:00:00.000Z` })
    await alta({ operationType: 'SELL_FIAT', amount: 3, costAsset: 'EUR', costAmount: 90, timestamp: `${ANIO}-06-15T13:00:00.000Z` })
    await esperarRecalculo(request)

    // El aviso puede contar también otras operaciones de la base: se busca la del spec en la lista.
    const aviso = page.locator('[data-notice="aviso"]').filter({ hasText: /con lotes insuficientes en el ejercicio/ })
    await expect(async () => {
      await page.goto(`/fiscal?anio=${ANIO}`)
      await expect(aviso).toBeVisible({ timeout: 5_000 })
    }).toPass({ timeout: 40_000 })
    await aviso.getByRole('button', { name: 'Ver las operaciones' }).click()
    const enlace = aviso.getByRole('list', { name: 'Operaciones con lotes insuficientes' }).getByRole('link', { name: new RegExp(`${ACTIVO} del 15 jun ${ANIO}`) })
    await enlace.click()
    await expect(page).toHaveURL(/\/history\?.*tx=/)
    await expect(page.getByText(`faltan 2 ${ACTIVO} en tu historial`)).toBeVisible({ timeout: 15_000 })

    const avisos = await (await request.get('/api/settings/notifications?incluir=todas')).json() as { id: string; message: string; txId?: string }[]
    expect(avisos.find(a => a.id === 'lotes-insuficientes')?.txId).toBeTruthy()
  })
})

test('la campana lleva a la operación más antigua en Historial', async ({ page }) => {
  await page.route('**/api/settings/notifications**', r => r.fulfill({ json: [
    { id: 'lotes-insuficientes', type: 'warning', category: 'Fiscal', message: '1 operación con lotes insuficientes (AAA).', count: 1, txId: '00000000-0000-4000-8000-000000000709' },
  ] }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Avisos del sistema: 1' }).click()
  await page.getByRole('button', { name: 'Ver la más antigua en Historial' }).click()
  await expect(page).toHaveURL(/\/history\?tx=00000000-0000-4000-8000-000000000709/)
})

/** Guardar la opción y recalcular, interceptados. */
async function fakeBackend(page: Page) {
  const calls = { put: [] as string[], fifo: 0 }
  let valor = 'false'
  await page.route('**/api/settings/config', async route => {
    const req = route.request()
    if (req.method() === 'PUT') {
      const { key, value } = req.postDataJSON() as { key: string; value: string }
      if (key === 'fifo_deficit_coste_cero') { calls.put.push(value); valor = value }
      return route.fulfill({ json: { success: true } })
    }
    const real = await route.fetch()
    await route.fulfill({ response: real, json: { ...(await real.json()), fifo_deficit_coste_cero: valor } })
  })
  await page.route('**/api/fifo/run', route => {
    calls.fifo++
    return route.fulfill({ json: { success: true, lotsCreated: 0, lotsConsumed: 0, totalGainEur: 0, totalLossEur: 0, errors: [], warnings: [], pendingWithdrawals: 0, shortfalls: [] } })
  })
  return calls
}

test('Ajustes: la opción prudente pide confirmación, recalcula y ofrece Deshacer', async ({ page }) => {
  const calls = await fakeBackend(page)
  await page.goto('/settings?tab=fiscal')
  const tarjeta = page.getByRole('region', { name: 'Ventas con lotes insuficientes' })
  const sw = tarjeta.getByRole('switch', { name: 'Computar la parte sin lote con coste 0' })
  await expect(sw).not.toBeChecked()
  await expect(sw).toBeEnabled()

  await tarjeta.getByText('Computar la parte sin lote con coste 0', { exact: true }).click()
  const dialogo = page.getByRole('dialog', { name: 'Computar la parte sin lote con coste 0' })
  await expect(dialogo).toContainText('Se recalculará el FIFO.')
  await dialogo.getByRole('button', { name: 'Cancelar' }).click()
  await expect(sw).not.toBeChecked()
  expect(calls.put).toEqual([])

  await tarjeta.getByText('Computar la parte sin lote con coste 0', { exact: true }).click()
  await page.getByRole('button', { name: 'Cambiar la opción y recalcular' }).click()
  await expect(sw).toBeChecked()
  expect(calls).toEqual({ put: ['true'], fifo: 1 })

  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect(sw).not.toBeChecked()
  expect(calls).toEqual({ put: ['true', 'false'], fifo: 2 })
})

test('Ajustes: si falla el recálculo, la opción queda activada y se dice que falta recalcular', async ({ page }) => {
  await fakeBackend(page)
  await page.route('**/api/fifo/run', r => r.fulfill({ status: 500, json: { error: 'Error interno' } }))
  await page.goto('/settings?tab=fiscal')
  const tarjeta = page.getByRole('region', { name: 'Ventas con lotes insuficientes' })
  const sw = tarjeta.getByRole('switch', { name: 'Computar la parte sin lote con coste 0' })
  await expect(sw).toBeEnabled()
  await tarjeta.getByText('Computar la parte sin lote con coste 0', { exact: true }).click()
  await page.getByRole('button', { name: 'Cambiar la opción y recalcular' }).click()
  await expect(page.getByText('Opción guardada, falta recalcular el FIFO')).toBeVisible()
  await expect(sw).toBeChecked()
})

for (const theme of ['dark', 'light'] as const) {
  test(`aviso de Fiscal y tarjeta de Ajustes sin violaciones de axe (tema ${theme})`, async ({ page }) => {
    await page.route('**/api/fiscal/years', r => r.fulfill({ json: [ANIO] }))
    await page.route(`**/api/fiscal/${ANIO}/summary`, async r => {
      const real = await r.fetch()
      await r.fulfill({ response: real, json: { ...(await real.json()), operacionesConDeficit: 2, deficitsCosteCero: 0 } })
    })
    await page.route(`**/api/fiscal/${ANIO}/deficits`, r => r.fulfill({ json: [{ id: '00000000-0000-4000-8000-000000000709', fecha: `${ANIO}-02-01`, tipo: 'SELL', activos: ['AAA'] }] }))
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await page.goto(`/fiscal?anio=${ANIO}`)
    const aviso = page.locator('[data-notice="aviso"]').filter({ hasText: 'con lotes insuficientes en el ejercicio' })
    await aviso.getByRole('button', { name: 'Ver las operaciones' }).click({ timeout: 15_000 })
    await expect(aviso.getByRole('link', { name: /^Ver en Historial/ })).toHaveCount(1)
    const enFiscal = await (await axeEstable(page)).withTags(WCAG).include('[data-notice="aviso"]').analyze()
    expect(enFiscal.violations.map(v => v.id)).toEqual([])

    await page.goto('/settings?tab=fiscal')
    await expect(page.getByRole('switch', { name: 'Computar la parte sin lote con coste 0' })).toBeVisible()
    const enAjustes = await (await axeEstable(page)).withTags(WCAG).include('section[aria-label="Ventas con lotes insuficientes"]').analyze()
    expect(enAjustes.violations.map(v => v.id)).toEqual([])
  })
}
