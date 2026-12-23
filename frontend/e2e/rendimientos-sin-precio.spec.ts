import { expect, test } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// Rendimientos sin precio (#707): un rendimiento de un activo sin precio de
// mercado no se suma a 0 € en silencio. Se lista en el aviso de Fiscal, se
// marca «Sin precio» en la tabla de rendimientos y su precio se indica en
// Importación; al guardarlo, la fila desaparece y Fiscal lo suma. Datos
// sintéticos creados por API (activo inventado, sin precio en ninguna fuente)
// y borrados al terminar.
//
// Cada rendimiento va seguido de su pérdida (LOST) el mismo día: así el activo
// sin precio no está en cartera en ningún cierre diario. Si lo estuviera, la
// preparación del P&L diario (#334) quedaría pendiente mientras exista y
// rompería otro spec que corra en paralelo (resumen-semana).

const ACTIVO = 'E2ESINPRECIO'
const ANIO = 2024
const WALLET = 'E2E sin precio 707'

/** Pérdida de las unidades recibidas, una hora después y el mismo día. */
async function perder(request: import('@playwright/test').APIRequestContext, walletId: string, amount: number) {
  await registrarActivo(request, ACTIVO)
  const r = await request.post('/api/transactions/manual', {
    data: { operationType: 'LOST', asset: ACTIVO, wallet_id: walletId, amount, notes: 'e2e #707', timestamp: `${ANIO}-06-15T13:00:00.000Z` },
  })
  expect(r.ok()).toBe(true)
  await esperarRecalculo(request)
}

test.describe('rendimiento sin precio (#707)', () => {
  let walletId: string | undefined

  /** Borra las operaciones y la wallet del spec, también las que dejara una ejecución interrumpida. */
  async function limpiar(request: import('@playwright/test').APIRequestContext) {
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

  test.beforeEach(async ({ request }) => limpiar(request))
  test.afterEach(async ({ request }) => limpiar(request))

  test('se lista en Fiscal y, al indicar su precio en Importación, desaparece y Fiscal lo suma', async ({ page, request }) => {
    test.setTimeout(90_000)
    const wallet = await request.post('/api/wallets', { data: { name: WALLET, type: 'hardware' } })
    expect(wallet.ok()).toBe(true)
    walletId = (await wallet.json() as { id: string }).id
    await registrarActivo(request, ACTIVO)
    const alta = await request.post('/api/transactions/manual', {
      data: { operationType: 'STAKING_REWARD', asset: ACTIVO, wallet_id: walletId, amount: 4, timestamp: `${ANIO}-06-15T12:00:00.000Z` },
    })
    expect(alta.ok()).toBe(true)
    await perder(request, walletId!, 4)

    // Fiscal: el aviso de operaciones sin precio lo lista.
    await page.goto(`/fiscal?anio=${ANIO}`)
    const aviso = page.locator('[data-notice="aviso"]').filter({ hasText: /sin precio|por falta de precio/ })
    await aviso.getByRole('button', { name: 'Ver las operaciones' }).click({ timeout: 15_000 })
    const lista = aviso.getByRole('list', { name: 'Operaciones valoradas sin precio' })
    await expect(lista.getByRole('link', { name: `Ver en Historial: Staking de ${ACTIVO} del 15 jun ${ANIO}` })).toBeVisible()

    // Tabla de rendimientos: «Sin precio», no 0,00 €.
    await page.goto(`/fiscal?vista=operaciones&anio=${ANIO}&seccion=rendimientos`)
    const seccion = page.locator('#fiscal-rendimientos')
    // Con muchos rendimientos los meses empiezan plegados: se abre junio.
    const junio = seccion.locator('button:visible', { hasText: /^junio/ }).first()
    await junio.waitFor({ timeout: 15_000 })
    if (await junio.getAttribute('aria-expanded') === 'false') await junio.click()
    await expect(seccion.getByRole('link', { name: `Sin precio: no suma en el total. Indica el precio del rendimiento de ${ACTIVO} del 15 jun ${ANIO} en Importación` }).first())
      .toBeVisible({ timeout: 15_000 })

    // Importación: el panel de precios pendientes lo lista y permite indicar el precio.
    await page.goto('/import')
    const panel = page.getByRole('region', { name: 'Precios pendientes: rendimientos sin precio' })
    const fila = panel.locator('[data-rendimiento-sin-precio]').filter({ hasText: ACTIVO })
    await expect(fila).toBeVisible({ timeout: 15_000 })
    const campo = fila.getByRole('spinbutton', { name: new RegExp(`Precio en euros por unidad de ${ACTIVO}`) })
    // Un negativo se marca en línea y no se puede guardar.
    await campo.fill('-1')
    await expect(campo).toHaveAttribute('aria-invalid', 'true')
    await expect(fila.getByText('El precio debe ser mayor o igual que 0')).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Guardar precios' })).toBeDisabled()
    await campo.fill('2.5')
    await expect(campo).not.toHaveAttribute('aria-invalid', 'true')
    await panel.getByRole('button', { name: 'Guardar precios' }).click()
    await expect(fila).toHaveCount(0, { timeout: 30_000 })

    // Fiscal ya lo valora: precio en la transacción y fuera de la lista de sin precio.
    const sinPrecio = await (await request.get(`/api/fiscal/${ANIO}/sin-precio`)).json() as { activos: string[] }[]
    expect(sinPrecio.some(o => o.activos.includes(ACTIVO))).toBe(false)
    const { rendimientos } = await (await request.get(`/api/fiscal/${ANIO}/events`)).json() as { rendimientos: { activo: string; valorEur: number; sinPrecio: boolean }[] }
    expect(rendimientos.find(r => r.activo === ACTIVO)).toMatchObject({ valorEur: 10, sinPrecio: false })
  })
  test('al editar la fecha de un rendimiento, avisa de que el precio era de la fecha anterior y ofrece el de mercado (decisión B)', async ({ page, request }) => {
    const wallet = await request.post('/api/wallets', { data: { name: WALLET, type: 'hardware' } })
    walletId = (await wallet.json() as { id: string }).id
    const alta = await request.post('/api/transactions/manual', {
      data: { operationType: 'STAKING_REWARD', asset: ACTIVO, wallet_id: walletId, amount: 4, pricePerUnit: 3, timestamp: `${ANIO}-06-15T12:00:00.000Z` },
    })
    expect(alta.ok()).toBe(true)
    await perder(request, walletId!, 4)
    // Precio de mercado del nuevo día, sintético.
    await page.route('**/api/prices/historical**', r => r.fulfill({ json: { asset: ACTIVO, date: `${ANIO}-06-20`, price_eur: 7, source: 'binance' } }))

    await page.goto(`/history?buscar=${ACTIVO}`)
    await page.getByRole('row').filter({ hasText: 'Staking' }).getByRole('button', { name: 'Editar transacción' }).first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: 'Editar operación' })).toBeVisible()
    await expect(dialog.locator('[data-precio-desfasado]')).toHaveCount(0)

    await dialog.getByLabel(/^Fecha y hora/).fill(`${ANIO}-06-20T12:00`)
    const aviso = dialog.locator('[data-precio-desfasado]')
    await expect(aviso).toContainText('era de la fecha anterior')
    // La persona decide: el precio guardado sigue hasta que elige el de mercado.
    await aviso.getByRole('button', { name: /^Usar .*7.* \(mercado\)$/ }).click()
    await expect(aviso).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cerrar' }).click()
  })
})
