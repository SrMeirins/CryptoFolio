import { expect, test } from './base'

// Editar una dirección en Ajustes, Wallets conserva su red (#826). Crea su wallet
// y sus datos por API y la borra al terminar.

type Direccion = { id: string; network_id: string | null; address: string | null }
type Wallet = { id: string; addresses: Direccion[] }

test('editar la dirección conserva la red, y cambiarla por API la cambia', async ({ page, request }) => {
  const nombre = `E2E Red ${Date.now()}`
  const redes = await (await request.get('/api/wallets/networks')).json() as { id: string; name: string }[]
  const [ethereum, bitcoin] = ['Ethereum', 'Bitcoin'].map(n => redes.find(r => r.name === n)!)
  const creada = await request.post('/api/wallets', { data: { name: nombre, type: 'hardware' } })
  expect(creada.status()).toBe(201)
  const id = (await creada.json() as { id: string }).id
  try {
    const alta = await request.post(`/api/wallets/${id}/addresses`, { data: { network_id: ethereum.id, address: '0xe2eredinicial' } })
    expect(alta.status()).toBe(201)
    const addressId = (await alta.json() as { id: string }).id
    const leer = async () => {
      const wallets = await (await request.get('/api/wallets')).json() as Wallet[]
      return wallets.find(w => w.id === id)!.addresses.find(a => a.id === addressId)!
    }

    await page.goto('/settings?tab=wallets')
    const tarjeta = page.getByRole('region', { name: `Wallet ${nombre}` })
    await tarjeta.getByRole('button', { name: 'Expandir redes' }).click()
    await tarjeta.getByRole('button', { name: 'Editar', exact: true }).click()
    await tarjeta.getByPlaceholder('Dirección pública...').fill('0xe2erededitada')
    const guardado = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith(`/addresses/${addressId}`))
    await tarjeta.getByRole('button', { name: 'Guardar dirección' }).click()
    expect((await guardado).ok()).toBe(true)
    // La fila vuelve a lectura con la dirección nueva (truncada) y la misma red.
    await expect(tarjeta.getByPlaceholder('Dirección pública...')).toHaveCount(0)
    await expect(tarjeta.getByText('Ethereum', { exact: true })).toBeVisible()
    await expect.poll(async () => (await leer()).address).toBe('0xe2erededitada')
    expect((await leer()).network_id).toBe(ethereum.id)

    const cambio = await request.put(`/api/wallets/${id}/addresses/${addressId}`, { data: { network_id: bitcoin.id } })
    expect(cambio.ok()).toBe(true)
    expect(await leer()).toMatchObject({ network_id: bitcoin.id, address: '0xe2erededitada' })
  } finally {
    await request.delete(`/api/wallets/${id}`)
  }
})
