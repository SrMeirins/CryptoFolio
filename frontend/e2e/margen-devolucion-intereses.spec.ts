import { expect, test, type APIRequestContext } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'

// Devolución de margen con intereses (#828): la vista previa cuenta como
// transmitido solo lo que tiene efecto fiscal (los intereses) y el detalle no
// presenta el total devuelto como valor de la operación. Datos sintéticos
// creados por API (una wallet propia y BTC) y borrados al terminar; no
// dependen del volumen del backend ni del precio de mercado.

const WALLET = 'E2E devolución margen 828'
const ACTIVO = 'BTC'
const ANIO = 2024

type Efecto = { ingresosEur: number; consumos: { tipoFiscal: string; ingresosEur: number }[] }

const creadas: string[] = []

async function alta(request: APIRequestContext, data: Record<string, unknown>) {
  const r = await request.post('/api/transactions/manual', { data })
  expect(r.ok(), await r.text()).toBe(true)
  creadas.push(((await r.json()) as { id: string }).id)
  await esperarRecalculo(request)
}

async function limpiar(request: APIRequestContext) {
  for (const id of creadas.splice(0).reverse()) await borrarOperacion(request, id)
  await esperarRecalculo(request)
  const wallets = await request.get('/api/wallets')
  if (wallets.ok()) {
    for (const w of ((await wallets.json()) as { id: string; name: string }[]).filter(x => x.name === WALLET)) await request.delete(`/api/wallets/${w.id}`)
  }
}

test.beforeEach(async ({ request }) => limpiar(request))
test.afterEach(async ({ request }) => limpiar(request))

test('una devolución con intereses cuenta como transmitido solo los intereses y el detalle rotula el total devuelto', async ({ page, request }) => {
  test.setTimeout(90_000)
  const wallet = await request.post('/api/wallets', { data: { name: WALLET, type: 'exchange' } })
  expect(wallet.ok()).toBe(true)
  const walletId = (await wallet.json() as { id: string }).id
  const en = (dia: string) => `${ANIO}-06-${dia}T12:00:00.000Z`
  await alta(request, { operationType: 'BUY_FIAT', asset: ACTIVO, amount: 10, costAsset: 'EUR', costAmount: 100, pricePerUnit: 10, wallet_id: walletId, timestamp: en('01') })
  await alta(request, { operationType: 'MARGIN_BORROW', asset: ACTIVO, amount: 5, costAsset: 'EUR', costAmount: 50, pricePerUnit: 10, wallet_id: walletId, timestamp: en('02') })

  // Vista previa: se devuelven 6 con 5 de deuda, así que 1 son intereses.
  const previa = await request.post('/api/transactions/manual/preview', { data: { operationType: 'MARGIN_REPAY', asset: ACTIVO, amount: 6, wallet_id: walletId, timestamp: en('03') } })
  expect(previa.ok()).toBe(true)
  const efecto = ((await previa.json()) as { efecto: Efecto }).efecto
  expect(efecto.consumos.some(c => c.tipoFiscal === 'NONE')).toBe(true)
  const fiscales = efecto.consumos.filter(c => c.tipoFiscal !== 'NONE').reduce((s, c) => s + c.ingresosEur, 0)
  expect(efecto.ingresosEur).toBeCloseTo(fiscales, 6)

  // Detalle de la operación guardada.
  await alta(request, { operationType: 'MARGIN_REPAY', asset: ACTIVO, amount: 6, wallet_id: walletId, timestamp: en('03') })
  await page.goto(`/history?buscar=${ACTIVO}`)
  await page.getByRole('row').filter({ hasText: 'Devolución margen' }).filter({ hasText: WALLET }).first().click()
  const dialogo = page.getByRole('dialog')
  await expect(dialogo.getByText('Total devuelto').first()).toBeVisible()
  await expect(dialogo.getByText('Valor de la operación')).toHaveCount(0)
})
