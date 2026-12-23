import { expect, test } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'

// Rótulo de la comisión de un traspaso interno (#717): la fila de Fiscal sale
// como «Comisión» y no con el código interno. Datos sintéticos creados por API
// y borrados al terminar. Compra a un precio muy bajo para que la comisión
// dé una ganancia que no sea cero con el precio de mercado. La fila se
// localiza buscando por la wallet de origen, propia de este fichero.

const WALLET = 'E2E traspaso interno 717'
const DESTINO = 'E2E traspaso interno 717 destino'
const ACTIVO = 'BTC'
const ANIO = 2024

type Api = import('@playwright/test').APIRequestContext

const creadas: string[] = []

async function alta(request: Api, data: Record<string, unknown>) {
  const r = await request.post('/api/transactions/manual', { data })
  expect(r.ok(), await r.text()).toBe(true)
  creadas.push(((await r.json()) as { id: string }).id)
  // Las altas recalculan en segundo plano (#713): la siguiente necesita el saldo.
  await esperarRecalculo(request)
}

async function limpiar(request: Api) {
  for (const id of creadas.splice(0).reverse()) await borrarOperacion(request, id)
  await esperarRecalculo(request)
  const wallets = await request.get('/api/wallets')
  if (wallets.ok()) {
    for (const w of ((await wallets.json()) as { id: string; name: string }[]).filter(x => x.name === WALLET || x.name === DESTINO)) await request.delete(`/api/wallets/${w.id}`)
  }
}

test.beforeEach(async ({ request }) => limpiar(request))
test.afterEach(async ({ request }) => limpiar(request))

test('la comisión de un traspaso interno sale como «Comisión»', async ({ page, request }) => {
  test.setTimeout(90_000)
  const wallet = await request.post('/api/wallets', { data: { name: WALLET, type: 'hardware' } })
  expect(wallet.ok()).toBe(true)
  const walletId = (await wallet.json() as { id: string }).id
  const destino = await request.post('/api/wallets', { data: { name: DESTINO, type: 'hardware' } })
  expect(destino.ok()).toBe(true)
  const destinoId = (await destino.json() as { id: string }).id
  await alta(request, { operationType: 'BUY_FIAT', asset: ACTIVO, amount: 10, costAsset: 'EUR', costAmount: 100, pricePerUnit: 10, wallet_id: walletId, timestamp: `${ANIO}-06-15T12:00:00.000Z` })
  await alta(request, { operationType: 'TRANSFER_INTERNAL', asset: ACTIVO, amount: 5, feeAsset: ACTIVO, feeAmount: 1, wallet_id: walletId, destinationWalletId: destinoId, timestamp: `${ANIO}-06-15T13:00:00.000Z` })

  await page.setViewportSize({ width: 1680, height: 1050 })
  await page.goto(`/fiscal?vista=operaciones&anio=${ANIO}`)
  const tabla = page.getByRole('table', { name: `Operaciones con ganancia o pérdida patrimonial de ${ANIO}` })
  await page.getByRole('searchbox', { name: 'Buscar por activo, wallet o clave AEAT' }).fill(WALLET)
  const fila = tabla.locator('tbody > tr')
  await expect(fila.getByText('Comisión', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(tabla).not.toContainText('TRANSFER_INTERNAL')
})
