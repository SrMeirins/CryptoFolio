import type { APIRequestContext } from '@playwright/test'
import { registrarActivo } from './activos'
import { expect, test } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'

// Retiro pendiente de destino (#724): el aviso de la campana lleva al Historial
// filtrado, el panel lo indica y deja asignar el destino sin salir. Datos
// sintéticos creados por API y borrados al terminar.

const ACTIVO = 'E2EPEND724'
const ORIGEN = 'E2E origen 724'
const DESTINO = 'E2E destino 724'

async function limpiar(request: APIRequestContext) {
  const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
  if (lista.ok()) {
    for (const f of ((await lista.json()) as { transactions: { id: string }[] }).transactions) await borrarOperacion(request, f.id)
  }
  await esperarRecalculo(request)
  const wallets = await request.get('/api/wallets')
  if (wallets.ok()) {
    for (const w of ((await wallets.json()) as { id: string; name: string }[]).filter(x => x.name === ORIGEN || x.name === DESTINO)) await request.delete(`/api/wallets/${w.id}`)
  }
  await request.delete(`/api/settings/assets/${ACTIVO}`)
}

test.describe('retiro sin destino (#724)', () => {
  test.beforeEach(async ({ request }) => limpiar(request))
  test.afterEach(async ({ request }) => limpiar(request))

  test('el aviso lleva al Historial filtrado y el panel permite asignar el destino', async ({ page, request }) => {
    test.setTimeout(120_000)
    const crear = async (name: string, type: string) => {
      const r = await request.post('/api/wallets', { data: { name, type } })
      expect(r.ok(), await r.text()).toBe(true)
      return (await r.json() as { id: string }).id
    }
    const origen = await crear(ORIGEN, 'exchange')
    const destino = await crear(DESTINO, 'hardware')
    await registrarActivo(request, ACTIVO)
    const alta = async (data: Record<string, unknown>, id?: string) => {
      const r = id
        ? await request.put(`/api/transactions/${id}`, { data: { asset: ACTIVO, wallet_id: origen, ...data } })
        : await request.post('/api/transactions/manual', { data: { asset: ACTIVO, wallet_id: origen, ...data } })
      expect(r.ok(), await r.text()).toBe(true)
      return (await r.json() as { id: string }).id
    }
    await alta({ operationType: 'STAKING_REWARD', amount: 2, pricePerUnit: 10, timestamp: '2024-06-15T12:00:00.000Z' })
    const retiro = { operationType: 'WITHDRAW', amount: 1, amountNet: 1, timestamp: '2024-06-16T12:00:00.000Z' }
    const id = await alta({ ...retiro, destinationWalletId: destino })
    await alta({ ...retiro, destinationWalletId: null }, id)
    await esperarRecalculo(request)

    // Campana: el aviso nombra la acción y lleva al Historial con el filtro.
    await page.goto('/')
    await page.getByRole('button', { name: /^Avisos del sistema: \d+/ }).click()
    await page.getByRole('button', { name: 'Ver los retiros pendientes' }).click()
    await expect(page).toHaveURL(/\/history\?.*pendientes=1/)

    // Solo el retiro del spec, para no depender de otros pendientes de la base.
    await page.goto(`/history?pendientes=1&buscar=${ACTIVO}`)
    await page.getByRole('button', { name: /^Filtros, 1 activo/ }).click()
    await expect(page.getByRole('button', { name: 'Destino pendiente', pressed: true })).toBeVisible()
    await page.getByRole('row', { name: new RegExp(ACTIVO) }).first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByText('Pendiente de destino', { exact: false }).first()).toBeVisible({ timeout: 15_000 })

    await dialog.getByRole('button', { name: 'Destino del retiro' }).click()
    await page.getByRole('option', { name: DESTINO }).click()
    await dialog.getByRole('button', { name: 'Asignar destino' }).click()
    await expect(dialog.getByText('Pendiente de destino', { exact: false })).toHaveCount(0, { timeout: 30_000 })

    const filas = await (await request.get(`/api/transactions?destination_pending=true&search=${ACTIVO}`)).json() as { transactions: unknown[] }
    expect(filas.transactions).toHaveLength(0)
    await esperarRecalculo(request)
  })
})
