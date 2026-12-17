import { expect, test } from './base'

// Pérdidas no computables (#708, art. 33.5 LIRPF): donar con pérdida no resta
// del neto de Fiscal y se ve aparte como «No computable»; una pérdida (LOST)
// solo computa si se marca como justificada. Datos sintéticos creados por API
// (activos inventados, sin precio en ninguna fuente: la donación y la pérdida
// se valoran a 0 € y dan una pérdida igual al coste) y borrados al terminar.
// Compra y salida el mismo día, para que el activo sin precio no quede en
// cartera en ningún cierre diario (ver rendimientos-sin-precio.spec.ts).

const WALLET = 'E2E no computable 708'
const DONADO = 'E2EDONACION'
const PERDIDO = 'E2EPERDIDO'

type Api = import('@playwright/test').APIRequestContext

async function alta(request: Api, data: Record<string, unknown>) {
  const r = await request.post('/api/transactions/manual', { data })
  expect(r.ok()).toBe(true)
  return (await r.json() as { id?: string })
}

async function resumen(request: Api, anio: number) {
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
        for (const f of ((await lista.json()) as { transactions: { id: string }[] }).transactions) await request.delete(`/api/transactions/${f.id}`)
      }
    }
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
    const anio = 2018
    const antes = await resumen(request, anio)
    await alta(request, { operationType: 'BUY_FIAT', asset: DONADO, amount: 1, costAsset: 'EUR', costAmount: 100, pricePerUnit: 100, wallet_id: walletId, timestamp: `${anio}-06-15T12:00:00.000Z` })
    await alta(request, { operationType: 'GIFT_SENT', asset: DONADO, amount: 1, wallet_id: walletId, timestamp: `${anio}-06-15T13:00:00.000Z` })

    const despues = await resumen(request, anio)
    expect(despues.netoPatrimonial).toBeCloseTo(antes.netoPatrimonial, 2)
    expect(despues.totalPerdidas).toBeCloseTo(antes.totalPerdidas, 2)
    expect(despues.totalNoComputable - antes.totalNoComputable).toBeCloseTo(-100, 2)

    await page.goto(`/fiscal?anio=${anio}`)
    const celda = page.getByRole('button', { name: 'Ver No computable en Operaciones' })
    await expect(celda).toContainText('100,00', { timeout: 15_000 })
    await celda.click()
    await expect(page).toHaveURL(/vista=operaciones/)
    await expect(page.getByRole('button', { name: 'Pérdida no computable' }).first()).toBeVisible({ timeout: 15_000 })
  })

  test('una pérdida no computa hasta marcarla como justificada', async ({ page, request }) => {
    test.setTimeout(90_000)
    const anio = 2017
    const antes = await resumen(request, anio)
    await alta(request, { operationType: 'BUY_FIAT', asset: PERDIDO, amount: 1, costAsset: 'EUR', costAmount: 50, pricePerUnit: 50, wallet_id: walletId, timestamp: `${anio}-06-15T12:00:00.000Z` })
    await alta(request, { operationType: 'LOST', asset: PERDIDO, amount: 1, wallet_id: walletId, timestamp: `${anio}-06-15T13:00:00.000Z` })
    expect((await resumen(request, anio)).netoPatrimonial).toBeCloseTo(antes.netoPatrimonial, 2)

    await page.goto(`/fiscal?vista=operaciones&anio=${anio}`)
    await page.getByRole('searchbox').fill(PERDIDO, { timeout: 15_000 })
    await expect(page.getByRole('button', { name: 'Pérdida no computable' }).first()).toBeVisible({ timeout: 15_000 })
    // En la tabla, el interruptor está en los lotes desplegados; en tarjetas (pantalla estrecha), a la vista.
    const lotes = page.getByRole('button', { name: `Ver los lotes de ${PERDIDO} del 15 jun 2017` })
    if (await lotes.isVisible()) await lotes.click()
    const interruptor = page.getByRole('switch', { name: 'Pérdida justificada' })
    await expect(interruptor).not.toBeChecked()
    await page.getByText('Pérdida justificada', { exact: true }).click()
    await expect(page.getByText('Pérdida justificada: ya computa')).toBeVisible({ timeout: 15_000 })
    await expect(interruptor).toBeChecked()
    expect((await resumen(request, anio)).netoPatrimonial - antes.netoPatrimonial).toBeCloseTo(-50, 2)
  })
})
