import { expect, test, type APIRequestContext } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// Vínculo entre la salida y la llegada de un traspaso (#693). Crea sus propios
// datos por API (dos wallets y un activo inventado) y los borra al terminar: no
// depende del volumen del backend.

const ACTIVO = 'E2ETRASPASO'

async function crearEscenario(request: APIRequestContext) {
  const wallet = async (name: string) => {
    const r = await request.post('/api/wallets', { data: { name, type: 'hardware' } })
    expect(r.ok()).toBe(true)
    return (await r.json() as { id: string }).id
  }
  const origen = await wallet('E2E traspaso origen')
  const destino = await wallet('E2E traspaso destino')
  const op = async (data: Record<string, unknown>) => {
    await registrarActivo(request, ACTIVO)
    const r = await request.post('/api/transactions/manual', { data: { asset: ACTIVO, ...data } })
    expect(r.ok()).toBe(true)
  }
  await op({ operationType: 'BUY_FIAT', amount: 10, costAsset: 'EUR', costAmount: 1000, pricePerUnit: 100, wallet_id: origen, timestamp: '2024-01-10T12:00:00.000Z' })
  await op({ operationType: 'WITHDRAW', amount: 4, wallet_id: origen, destinationWalletId: destino, timestamp: '2024-02-01T10:00:00.000Z' })
  await op({ operationType: 'DEPOSIT_CRYPTO', amount: 4, pricePerUnit: 100, costAsset: 'EUR', costAmount: 400, wallet_id: destino, timestamp: '2024-02-01T10:20:00.000Z' })
  await esperarRecalculo(request)
  return [origen, destino]
}

async function limpiar(request: APIRequestContext, wallets: string[]) {
  const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
  const filas = ((await lista.json()) as { transactions: { id: string }[] }).transactions
  for (const f of filas) await borrarOperacion(request, f.id)
  await esperarRecalculo(request)
  for (const w of wallets) await request.delete(`/api/wallets/${w}`)
}

test('la llegada y la salida de un traspaso se enlazan en el detalle', async ({ page, request }) => {
  const wallets = await crearEscenario(request)
  try {
    await page.goto(`/history?buscar=${ACTIVO}`)
    const filas = page.getByRole('row').filter({ hasText: ACTIVO })
    await expect(filas).toHaveCount(3)

    // Marca visible en la fila.
    await expect(filas.filter({ hasText: 'Llega de E2E traspaso origen' })).toHaveCount(1)
    await expect(filas.filter({ hasText: 'Llega a E2E traspaso destino' })).toHaveCount(1)

    // De la llegada a la salida.
    await filas.filter({ hasText: 'Llega de E2E traspaso origen' }).click()
    const dialogo = page.getByRole('dialog')
    await expect(dialogo.getByText('Salida del traspaso')).toBeVisible()
    await dialogo.getByRole('button', { name: /^Retirada/ }).click()

    // De la salida a la llegada.
    await expect(dialogo.getByText('Llegada del traspaso')).toBeVisible()
    await dialogo.getByRole('button', { name: /^Depósito cripto/ }).click()
    await expect(dialogo.getByText('Salida del traspaso')).toBeVisible()
  } finally {
    await limpiar(request, wallets)
  }
})
