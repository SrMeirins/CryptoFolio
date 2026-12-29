import { expect, test } from '@playwright/test'

// Rendimiento del Dashboard (#740): activar la privacidad llega al siguiente
// pintado en menos de 100 ms y un tick de precios no repinta toda la pantalla.
// Solo lectura: la privacidad vive en el almacenamiento del navegador de la prueba.

test('activar la privacidad pinta en menos de 100 ms en el Dashboard', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const grupo = page.getByTestId('kpi-cards')
  await grupo.waitFor({ timeout: 15_000 })
  await expect(grupo.locator('.skeleton')).toHaveCount(0, { timeout: 15_000 })
  const boton = page.getByRole('button', { name: 'Ocultar importes' })
  await expect(boton).toBeVisible()

  // Del clic al siguiente pintado: dos fotogramas, el segundo tras el pintado del primero.
  const ms = await boton.evaluate(async (el) => {
    const t0 = performance.now()
    ;(el as HTMLElement).click()
    await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))
    return performance.now() - t0
  })
  await expect(page.getByRole('button', { name: 'Mostrar importes' })).toBeVisible()
  await expect(grupo).toContainText('••••')
  console.log(`privacidad: ${ms.toFixed(1)} ms`)
  expect(ms).toBeLessThan(100)
})
