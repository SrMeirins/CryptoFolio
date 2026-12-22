import { expect, test } from './base'

// Nombres de wallet sin distinguir mayúsculas (#722). Crea sus propias wallets
// por API y las borra al terminar.

const MENSAJE = /Ya existe la wallet «E2E Caja [0-9]+»: elige otro nombre \(no se distinguen mayúsculas y minúsculas\)/

test('una wallet con el nombre de otra en distinta caja se rechaza, por API y en el formulario', async ({ page, request }) => {
  const nombre = `E2E Caja ${Date.now()}`
  const creada = await request.post('/api/wallets', { data: { name: nombre, type: 'hardware' } })
  expect(creada.status()).toBe(201)
  const id = (await creada.json() as { id: string }).id
  try {
    const repetida = await request.post('/api/wallets', { data: { name: nombre.toLowerCase(), type: 'hardware' } })
    expect(repetida.status()).toBe(409)
    expect((await repetida.json() as { error: string }).error).toMatch(MENSAJE)

    await page.goto('/settings?tab=wallets')
    await page.getByRole('button', { name: 'Nueva wallet' }).click()
    const campo = page.getByLabel('Nombre *')
    await campo.fill(nombre.toUpperCase())
    await page.getByRole('button', { name: 'Crear wallet' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Ya existe la wallet' })).toHaveText(MENSAJE)
    await expect(campo).toHaveAttribute('aria-invalid', 'true')
    // Al corregir el nombre, el error desaparece.
    await campo.fill(`${nombre} bis`)
    await expect(campo).toHaveAttribute('aria-invalid', 'false')
    await expect(page.getByRole('alert').filter({ hasText: 'Ya existe la wallet' })).toHaveCount(0)
  } finally {
    await request.delete(`/api/wallets/${id}`)
  }
})
