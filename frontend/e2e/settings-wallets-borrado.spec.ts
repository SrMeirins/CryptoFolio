import { expect, test, type APIRequestContext, type Page } from './base'

// Borrado de wallets y direcciones en Ajustes (#711). Crea sus propios datos por
// API (wallets y un activo inventado) y los borra al terminar.

const ACTIVO = 'E2EBORRADO'

async function crearWallet(request: APIRequestContext, name: string) {
  const r = await request.post('/api/wallets', { data: { name, type: 'hardware' } })
  expect(r.ok()).toBe(true)
  return (await r.json() as { id: string }).id
}

async function borrarDatos(request: APIRequestContext, wallets: string[]) {
  const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
  const filas = ((await lista.json()) as { transactions: { id: string }[] }).transactions
  for (const f of filas) await request.delete(`/api/transactions/${f.id}`)
  for (const w of wallets) await request.delete(`/api/wallets/${w}`)
}

const aviso = (page: Page, titulo: string) => page.getByRole('alert').filter({ hasText: titulo })

test('una wallet con un traspaso no se borra y se dice por qué', async ({ page, request }) => {
  const sello = Date.now()
  const nombre = `E2E borrado origen ${sello}`
  const origen = await crearWallet(request, nombre)
  const destino = await crearWallet(request, `E2E borrado destino ${sello}`)
  try {
    const op = async (data: Record<string, unknown>) => {
      const r = await request.post('/api/transactions/manual', { data: { asset: ACTIVO, ...data } })
      expect(r.ok()).toBe(true)
    }
    await op({ operationType: 'BUY_FIAT', amount: 10, costAsset: 'EUR', costAmount: 1000, pricePerUnit: 100, wallet_id: origen, timestamp: '2024-01-10T12:00:00.000Z' })
    await op({ operationType: 'WITHDRAW', amount: 4, wallet_id: origen, destinationWalletId: destino, timestamp: '2024-02-01T10:00:00.000Z' })

    await page.goto('/settings?tab=wallets')
    const tarjeta = page.getByRole('region', { name: `Wallet ${nombre}` })
    const eliminar = tarjeta.getByRole('button', { name: `Eliminar ${nombre}` })
    await expect(eliminar).toHaveAttribute('aria-disabled', 'true')
    await eliminar.click({ force: true })
    await expect(page.getByRole('status').filter({ hasText: 'No se puede borrar' })).toContainText(/Tiene \d+ operaciones/)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Con el recuento atrasado el botón está activo: responde la API con 409.
    await page.route('**/api/wallets/summary', route => route.fulfill({ json: [] }))
    await page.reload()
    await eliminar.click()
    await page.getByRole('dialog').getByRole('button', { name: `Borrar la wallet ${nombre}` }).click()
    await expect(aviso(page, 'No se pudo borrar la wallet')).toContainText(/Tiene \d+ operaciones/)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(tarjeta).toBeVisible()
  } finally {
    await borrarDatos(request, [origen, destino])
  }
})

test('los fallos de las direcciones avisan y borrar una pide confirmación', async ({ page, request }) => {
  const nombre = `E2E borrado direcciones ${Date.now()}`
  const wallet = await crearWallet(request, nombre)
  try {
    const alta = await request.post(`/api/wallets/${wallet}/addresses`, { data: { custom_network: 'Red E2E', address: 'direccion-sintetica-e2e' } })
    expect(alta.ok()).toBe(true)
    // Toda escritura sobre las direcciones falla mientras `fallar` esté activo.
    let fallar = true
    await page.route(/\/api\/wallets\/[0-9a-f-]{36}\/addresses/, route =>
      fallar ? route.fulfill({ status: 409, json: { error: 'Fallo sintético' } }) : route.fallback())

    await page.goto('/settings?tab=wallets')
    const tarjeta = page.getByRole('region', { name: `Wallet ${nombre}` })
    await tarjeta.getByRole('button', { name: 'Expandir redes' }).click()

    await tarjeta.getByRole('button', { name: 'Verificar ahora' }).click()
    await expect(aviso(page, 'No se pudo verificar la dirección')).toContainText('Fallo sintético')

    await tarjeta.getByRole('button', { name: 'Editar', exact: true }).click()
    await tarjeta.getByRole('button', { name: 'Guardar dirección' }).click()
    await expect(aviso(page, 'No se pudo guardar la dirección')).toBeVisible()
    await tarjeta.getByRole('button', { name: 'Cancelar' }).click()

    await tarjeta.getByRole('button', { name: 'Añadir red blockchain' }).click()
    await tarjeta.getByRole('button', { name: /Añadir manualmente/ }).click()
    await tarjeta.getByPlaceholder('Ej: Stacks, Kaspa...').fill('Otra red E2E')
    await tarjeta.getByRole('button', { name: 'Añadir red', exact: true }).click()
    await expect(aviso(page, 'No se pudo añadir la red')).toBeVisible()
    // El formulario sigue abierto con lo escrito.
    await expect(tarjeta.getByPlaceholder('Ej: Stacks, Kaspa...')).toHaveValue('Otra red E2E')

    const eliminar = tarjeta.getByRole('button', { name: 'Eliminar dirección' })
    const dialogo = page.getByRole('dialog', { name: 'Borrar dirección' })
    await eliminar.click()
    await dialogo.getByRole('button', { name: 'Cancelar' }).click()
    await expect(eliminar).toHaveCount(1)

    await eliminar.click()
    await dialogo.getByRole('button', { name: 'Borrar la dirección de Red E2E' }).click()
    await expect(aviso(page, 'No se pudo borrar la dirección')).toBeVisible()
    await expect(dialogo).toHaveCount(0)

    fallar = false
    await eliminar.click()
    await dialogo.getByRole('button', { name: 'Borrar la dirección de Red E2E' }).click()
    await expect(eliminar).toHaveCount(0)
  } finally {
    await borrarDatos(request, [wallet])
  }
})
