import { expect, test } from './base'

// Editar importadas sin formulario propio (#394). Solo lectura: abre el
// asistente y lo cierra sin guardar.

test('editar una venta importada abre en Detalles con sus datos', async ({ page }) => {
  await page.goto('/history?tipo=SELL')
  await expect(page.getByRole('table')).toBeVisible()
  await page.getByRole('button', { name: 'Editar transacción' }).first().click()

  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Editar operación' })).toBeVisible()
  await expect(dialog.getByLabel('Buscar tipo de operación')).toHaveCount(0)
  // Formulario equivalente de venta (con EUR o con cripto) con los campos precargados.
  await expect(dialog.getByText(/^Venta /).first()).toBeVisible()
  await expect(dialog.getByLabel(/^Activo (vendido|entregado)/)).not.toHaveValue('')
  await expect(dialog.getByLabel(/^Cantidad (vendida|entregada)/)).not.toHaveValue('')

  await dialog.getByRole('button', { name: 'Cerrar' }).click()
  await expect(dialog).toHaveCount(0)
})

test('los tipos de margen no se ofrecen al crear una operación', async ({ page }) => {
  await page.goto('/history')
  await page.getByRole('button', { name: /Nueva/ }).first().click()
  const dialog = page.getByRole('dialog')
  // «Ignorar» solo se ofrece al catalogar una fila de un CSV, no al crear (#551).
  await dialog.getByLabel('Buscar tipo de operación').fill('ignor')
  await expect(dialog.getByRole('button', { name: /^Ignorar/ })).toHaveCount(0)
  await dialog.getByLabel('Buscar tipo de operación').fill('compra')
  await expect(dialog.getByRole('button', { name: /^Compra con EUR/ })).toBeVisible()
  await dialog.getByLabel('Buscar tipo de operación').fill('margen')
  await expect(dialog.getByText('Préstamo de margen')).toHaveCount(0)
  await expect(dialog.getByText('Devolución de margen')).toHaveCount(0)
})
