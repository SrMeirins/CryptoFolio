import { expect, test } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// Pérdidas no computables (#708, art. 33.5 LIRPF): donar con pérdida no resta
// del neto de Fiscal y se ve aparte como «No computable»; una pérdida (LOST)
// solo computa si se marca como justificada. Datos sintéticos creados por API
// (activos inventados, sin precio en ninguna fuente: la donación y la pérdida
// se valoran a 0 € y dan una pérdida igual al coste) y borrados al terminar.
// Compra y salida el mismo día, para que el activo sin precio no quede en
// cartera en ningún cierre diario (ver rendimientos-sin-precio.spec.ts). Los
// ejercicios 2010 y 2011 son solo de este fichero: ni la demo ni otros specs los
// usan, y las cifras se comparan con las que hubiera antes, nunca con un total fijo.

const WALLET = 'E2E no computable 708'
const DONADO = 'E2EDONACION'
const PERDIDO = 'E2EPERDIDO'

type Api = import('@playwright/test').APIRequestContext

async function alta(request: Api, data: Record<string, unknown>) {
  if (typeof data.asset === 'string' && [DONADO, PERDIDO].includes(data.asset)) await registrarActivo(request, data.asset)
  const r = await request.post('/api/transactions/manual', { data })
  expect(r.ok()).toBe(true)
  return (await r.json() as { id?: string })
}

async function resumen(request: Api, anio: number) {
  // Las altas recalculan en segundo plano (#713).
  await esperarRecalculo(request)
  const r = await request.get(`/api/fiscal/${anio}/summary`)
  expect(r.ok()).toBe(true)
  return await r.json() as { netoPatrimonial: number; totalPerdidas: number; totalNoComputable: number }
}

test.describe('pérdidas no computables (#708)', () => {
  let walletId = ''

  async function limpiar(request: Api) {
    for (const activo of [DONADO, PERDIDO]) {
      const lista = await request.get(`/api/transactions?search=${activo}&limit=50`)
      if (lista.ok()) {
        for (const f of ((await lista.json()) as { transactions: { id: string }[] }).transactions) await borrarOperacion(request, f.id)
      }
    }
    await esperarRecalculo(request)
    const wallets = await request.get('/api/wallets')
    if (wallets.ok()) {
      for (const w of ((await wallets.json()) as { id: string; name: string }[]).filter(x => x.name === WALLET)) await request.delete(`/api/wallets/${w.id}`)
    }
  }

  test.beforeEach(async ({ request }) => {
    await limpiar(request)
    const wallet = await request.post('/api/wallets', { data: { name: WALLET, type: 'hardware' } })
    expect(wallet.ok()).toBe(true)
    walletId = (await wallet.json() as { id: string }).id
  })
  test.afterEach(async ({ request }) => limpiar(request))

  test('donar con pérdida no resta del neto y se ve aparte como «No computable»', async ({ page, request }) => {
    test.setTimeout(90_000)
    const anio = 2010
    const antes = await resumen(request, anio)
    await alta(request, { operationType: 'BUY_FIAT', asset: DONADO, amount: 1, costAsset: 'EUR', costAmount: 100, pricePerUnit: 100, wallet_id: walletId, timestamp: `${anio}-06-15T12:00:00.000Z` })
    await alta(request, { operationType: 'GIFT_SENT', asset: DONADO, amount: 1, wallet_id: walletId, timestamp: `${anio}-06-15T13:00:00.000Z` })

    const despues = await resumen(request, anio)
    expect(despues.netoPatrimonial).toBeCloseTo(antes.netoPatrimonial, 2)
    expect(despues.totalPerdidas).toBeCloseTo(antes.totalPerdidas, 2)
    expect(despues.totalNoComputable - antes.totalNoComputable).toBeCloseTo(-100, 2)

    await page.goto(`/fiscal?anio=${anio}`)
    const celda = page.getByRole('button', { name: 'Ver No computable en Operaciones' })
    await expect(celda).toContainText(new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2 }).format(Math.abs(despues.totalNoComputable)), { timeout: 15_000 })
    await celda.click()
    await expect(page).toHaveURL(/vista=operaciones/)
    await expect(page.getByRole('button', { name: 'Pérdida no computable' }).first()).toBeVisible({ timeout: 15_000 })
  })

  test('una pérdida no computa hasta marcarla como justificada', async ({ page, request }) => {
    test.setTimeout(90_000)
    const anio = 2011
    const antes = await resumen(request, anio)
    await alta(request, { operationType: 'BUY_FIAT', asset: PERDIDO, amount: 1, costAsset: 'EUR', costAmount: 50, pricePerUnit: 50, wallet_id: walletId, timestamp: `${anio}-06-15T12:00:00.000Z` })
    await alta(request, { operationType: 'LOST', asset: PERDIDO, amount: 1, wallet_id: walletId, timestamp: `${anio}-06-15T13:00:00.000Z` })
    expect((await resumen(request, anio)).netoPatrimonial).toBeCloseTo(antes.netoPatrimonial, 2)

    await page.goto(`/fiscal?vista=operaciones&anio=${anio}`)
    await page.getByRole('searchbox').fill(PERDIDO, { timeout: 15_000 })
    await expect(page.getByRole('button', { name: 'Pérdida no computable' }).first()).toBeVisible({ timeout: 15_000 })
    // En la tabla, el interruptor está en los lotes desplegados; en tarjetas (pantalla estrecha), a la vista.
    const lotes = page.getByRole('button', { name: `Ver los lotes de ${PERDIDO} del 15 jun 2011` })
    if (await lotes.isVisible()) await lotes.click()
    const interruptor = page.getByRole('switch', { name: 'Pérdida justificada' })
    await expect(interruptor).not.toBeChecked()
    await page.getByText('Pérdida justificada', { exact: true }).click()
    await expect(page.getByText('Pérdida justificada: ya computa')).toBeVisible({ timeout: 15_000 })
    await expect(interruptor).toBeChecked()
    expect((await resumen(request, anio)).netoPatrimonial - antes.netoPatrimonial).toBeCloseTo(-50, 2)
  })

  test('una pérdida se da de alta ya justificada desde el formulario', async ({ page, request }) => {
    test.setTimeout(90_000)
    const anio = 2011
    const antes = await resumen(request, anio)
    await alta(request, { operationType: 'BUY_FIAT', asset: PERDIDO, amount: 1, costAsset: 'EUR', costAmount: 50, pricePerUnit: 50, wallet_id: walletId, timestamp: `${anio}-06-15T12:00:00.000Z` })
    await page.goto('/history')
    await page.getByRole('button', { name: 'Nueva operación' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /^Pérdida/ }).click()
    const wallet = dialog.getByRole('combobox', { name: /^Wallet/ })
    await wallet.click()
    await wallet.fill(WALLET)
    await dialog.getByRole('option', { name: new RegExp(`^${WALLET}`) }).click()
    const activo = dialog.getByRole('combobox', { name: /^Activo perdido/ })
    await activo.click()
    await activo.fill(PERDIDO)
    await dialog.getByRole('option', { name: new RegExp(`^${PERDIDO}`) }).click()
    await dialog.getByLabel(/^Cantidad/).fill('1')
    await dialog.getByLabel(/^Fecha aproximada/).fill(`${anio}-06-15T18:00`)

    // Sin marcar, la vista previa dice que no computa; al marcarla, pasa a ser una pérdida que computa.
    const vivo = dialog.getByRole('complementary', { name: 'Resumen en vivo' })
    const interruptor = dialog.getByRole('switch', { name: 'Pérdida justificada' })
    await expect(interruptor).not.toBeChecked()
    await expect(vivo.getByRole('heading', { name: 'Pérdida que no computa' })).toBeVisible({ timeout: 15_000 })
    // Con el teclado: el foco del interruptor se ve (WCAG 2.4.7).
    await interruptor.focus()
    await page.keyboard.press('Space')
    await expect(interruptor).toBeChecked()
    await expect(interruptor.locator('..')).toHaveCSS('outline-style', 'solid')
    await expect(vivo.getByRole('heading', { name: 'Pérdida que no computa' })).toHaveCount(0, { timeout: 15_000 })
    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    await expect(dialog.getByRole('heading', { name: 'Operación guardada' })).toBeVisible({ timeout: 30_000 })
    expect((await resumen(request, anio)).netoPatrimonial - antes.netoPatrimonial).toBeCloseTo(-50, 2)
  })
})
