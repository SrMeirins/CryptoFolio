import { expect, test, type APIRequestContext } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// Escrituras sin esperar al FIFO (#713): el alta responde al guardar, el
// recálculo va en segundo plano agrupando las escrituras seguidas, reintentar
// con la misma clave no duplica y la interfaz enseña el recálculo hasta que
// acaba. Crea sus propios datos por API (una wallet y un activo inventado) y
// los borra al terminar: no depende del volumen del backend.

const ACTIVO = 'E2ERECALC'
const WALLET = 'E2E recálculo 713'
const BANNER = 'Recalculando tus ganancias y pérdidas, las cifras no son definitivas.'

/** Borra las operaciones de la wallet del spec y la wallet, también las de una ejecución interrumpida. */
async function limpiar(request: APIRequestContext) {
  const wallets = ((await (await request.get('/api/wallets')).json()) as { id: string; name: string }[]).filter(x => x.name === WALLET)
  for (const w of wallets) {
    const lista = await (await request.get(`/api/transactions?wallet_id=${w.id}&limit=50`)).json() as { transactions: { id: string; wallet_id: string }[] }
    for (const t of lista.transactions.filter(x => x.wallet_id === w.id)) await borrarOperacion(request, t.id)
  }
  await esperarRecalculo(request)
  for (const w of wallets) await request.delete(`/api/wallets/${w.id}`)
  await request.delete(`/api/settings/assets/${ACTIVO}`)
}

async function crearWallet(request: APIRequestContext) {
  const r = await request.post('/api/wallets', { data: { name: WALLET, type: 'exchange' } })
  expect(r.ok()).toBe(true)
  await registrarActivo(request, ACTIVO)
  return (await r.json() as { id: string }).id
}

const compra = (walletId: string, amount: number, dia: string) => ({
  operationType: 'BUY_FIAT', asset: ACTIVO, amount, costAsset: 'EUR', costAmount: amount * 100, pricePerUnit: 100,
  wallet_id: walletId, timestamp: `2024-01-${dia}T12:00:00.000Z`,
})

test.beforeEach(async ({ request }) => limpiar(request))
test.afterEach(async ({ request }) => limpiar(request))

test('dos altas seguidas responden al guardar y un recálculo posterior deja los dos lotes', async ({ request }) => {
  const walletId = await crearWallet(request)
  const a = await request.post('/api/transactions/manual', { data: compra(walletId, 1, '10') })
  const b = await request.post('/api/transactions/manual', { data: compra(walletId, 2, '11') })
  for (const r of [a, b]) {
    expect(r.ok()).toBe(true)
    expect(await r.json()).toMatchObject({ success: true, recalculando: true, id: expect.any(String) })
  }
  // Guardadas y con la marca: el estado no es «ok» hasta que termina el recálculo.
  expect(((await (await request.get('/api/fifo/estado')).json()) as { estado: string }).estado).toBe('en-curso')
  await esperarRecalculo(request)
  const { lots } = await (await request.get(`/api/v1/fifo/lots/${ACTIVO}`)).json() as { lots: { quantity_remaining: number | string }[] }
  expect(lots.reduce((s, l) => s + Number(l.quantity_remaining), 0)).toBeCloseTo(3, 9)
})

test('reintentar un alta con la misma clave de idempotencia no la duplica', async ({ request }) => {
  const walletId = await crearWallet(request)
  const headers = { 'Idempotency-Key': `e2e-713-${Date.now()}-reintento` }
  const primera = await request.post('/api/transactions/manual', { data: compra(walletId, 1, '12'), headers })
  const reintento = await request.post('/api/transactions/manual', { data: compra(walletId, 1, '12'), headers })
  expect(await reintento.json()).toEqual(await primera.json())
  const lista = await (await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)).json() as { transactions: unknown[] }
  expect(lista.transactions).toHaveLength(1)
})

test('tras guardar, la pantalla final y el aviso global muestran el recálculo hasta que termina', async ({ page, request }) => {
  await crearWallet(request)
  // El estado se sirve en curso hasta que la prueba lo suelta: no depende de cuánto tarde el motor.
  let soltar = false
  let fallido = false
  await page.route('**/api/fifo/estado', r => (soltar ? r.fallback() : r.fulfill({ json: fallido ? { estado: 'fallido' } : { estado: 'en-curso', fase: 'fifo', done: 1, total: 2 } })))
  await page.goto('/history')
  await expect(page.getByRole('button', { name: 'Nueva operación' }).first()).toBeVisible()
  await page.keyboard.press('n')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Buscar tipo de operación').fill('depósito eur')
  await page.keyboard.press('Enter')
  await dialog.getByLabel(/^Importe en EUR/).fill('123')
  const combo = dialog.getByRole('combobox', { name: /^Exchange o plataforma/ })
  await combo.click()
  await combo.fill(WALLET.slice(0, 8))
  await dialog.getByRole('option', { name: new RegExp(`^${WALLET}`) }).click()
  await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
  const guardar = page.waitForResponse(r => r.url().endsWith('/api/transactions/manual') && r.request().method() === 'POST')
  await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
  const respuesta = await guardar
  // El alta lleva su clave de idempotencia.
  expect(respuesta.request().headers()['idempotency-key']).toMatch(/^[0-9a-f]{32}$/)
  await expect(dialog.getByRole('heading', { name: 'Operación guardada' })).toBeVisible()
  await expect(dialog.getByText('Recalculando tus ganancias y pérdidas con esta operación.')).toBeVisible()
  await expect(page.getByText(BANNER)).toBeVisible()

  // Si falla, se recalcula desde la propia pantalla: el aviso global queda detrás del diálogo.
  fallido = true
  const recalcular = dialog.getByRole('button', { name: 'Recalcular las cifras' })
  await expect(recalcular).toBeVisible({ timeout: 15_000 })
  soltar = true
  await recalcular.click()
  await expect(recalcular).toHaveCount(0, { timeout: 30_000 })
  // El sondeo del estado es de 1,5 s: margen de varios ciclos.
  await expect(page.getByText(BANNER)).toHaveCount(0, { timeout: 30_000 })
  await expect(dialog.getByText('Recalculando tus ganancias y pérdidas con esta operación.')).toHaveCount(0)
  await expect(page.locator('[data-anuncio="recalculo"]')).toHaveText('Recálculo terminado: las cifras ya son definitivas.')
})

test('si se pierde la respuesta, volver atrás sin cambiar nada y confirmar conserva la clave y no duplica (#713)', async ({ page, request }) => {
  const walletId = await crearWallet(request)
  // El primer envío llega al servidor, pero su respuesta se pierde.
  const claves: string[] = []
  await page.route('**/api/transactions/manual', async r => {
    claves.push(r.request().headers()['idempotency-key'])
    if (claves.length > 1) return r.fallback()
    await r.fetch()
    return r.abort('connectionreset')
  })
  await page.goto('/history')
  await expect(page.getByRole('button', { name: 'Nueva operación' }).first()).toBeVisible()
  await page.keyboard.press('n')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Buscar tipo de operación').fill('depósito eur')
  await page.keyboard.press('Enter')
  await dialog.getByLabel(/^Importe en EUR/).fill('321')
  const combo = dialog.getByRole('combobox', { name: /^Exchange o plataforma/ })
  await combo.click()
  await combo.fill(WALLET.slice(0, 8))
  await dialog.getByRole('option', { name: new RegExp(`^${WALLET}`) }).click()
  await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
  await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
  await expect(dialog.getByRole('alert')).toContainText('No se sabe si se guardó la operación')
  await dialog.getByRole('button', { name: 'Atrás' }).click()
  await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
  await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
  await expect(dialog.getByRole('heading', { name: 'Operación guardada' })).toBeVisible()
  expect(claves).toHaveLength(2)
  expect(claves[1]).toBe(claves[0])
  const lista = await (await request.get(`/api/transactions?wallet_id=${walletId}&limit=50`)).json() as { transactions: unknown[] }
  expect(lista.transactions).toHaveLength(1)
})

test('con un recálculo en curso no se puede borrar y Historial muestra el aviso (#713)', async ({ page, request }) => {
  const walletId = await crearWallet(request)
  await request.post('/api/transactions/manual', { data: compra(walletId, 1, '13') })
  await esperarRecalculo(request)
  let estado: object = { estado: 'en-curso', fase: 'fifo', done: 1, total: 2 }
  await page.route('**/api/fifo/estado', r => r.fulfill({ json: estado }))
  await page.goto('/history')
  const borrar = page.getByRole('button', { name: 'Eliminar transacción' }).first()
  await expect(page.getByText(BANNER)).toBeVisible()
  await expect(borrar).toBeDisabled()
  // Al pasar a fallido, el aviso global también se ve aquí.
  estado = { estado: 'fallido' }
  await expect(page.getByRole('button', { name: 'Recalcular las cifras' })).toBeVisible({ timeout: 15_000 })
  await expect(borrar).toBeEnabled()
})

test('exportar con un recálculo fallido avisa y no bloquea la descarga (#713)', async ({ page }) => {
  const years = await (await page.request.get('/api/fiscal/years')).json() as number[]
  test.skip(years.length === 0, 'Sin ejercicios en estos datos')
  await page.route('**/api/fifo/estado', r => r.fulfill({ json: { estado: 'fallido' } }))
  await page.route('**/api/settings/config', r => (r.request().method() === 'PUT' ? r.fulfill({ json: { success: true } }) : r.fallback()))
  await page.goto(`/fiscal?anio=${years[0]}`)
  await page.getByRole('button', { name: 'Exportar' }).click()
  const dialogo = page.getByRole('dialog', { name: 'Exportar el ejercicio' })
  await expect(dialogo).toContainText('las cifras del fichero no son definitivas')
  await dialogo.getByRole('radio', { name: /^PDF/ }).check()
  const descarga = page.waitForEvent('download')
  await dialogo.getByRole('button', { name: 'Descargar' }).click()
  expect((await descarga).suggestedFilename()).toBe(`fiscal_${years[0]}.pdf`)
})
