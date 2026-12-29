import { expect, test, type Page } from './base'

// Título por pantalla y enlace «Saltar al contenido» (#748, WCAG 2.4.1 y 2.4.2).
// Solo lectura.

const soloLectura = (page: Page) => page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))

const RUTAS: Array<[string, string]> = [
  ['/', 'Dashboard · CryptoFolio'], ['/portfolio', 'Portfolio · CryptoFolio'],
  ['/fiscal', 'Fiscal · CryptoFolio'], ['/import', 'Importar · CryptoFolio'],
  ['/history', 'Historial · CryptoFolio'], ['/settings', 'Ajustes · CryptoFolio'],
]

for (const [ruta, titulo] of RUTAS) {
  test(`${ruta}: título «${titulo}»`, async ({ page }) => {
    await soloLectura(page)
    await page.goto(ruta)
    await expect(page).toHaveTitle(titulo)
  })
}

test('la primera parada de Tab es «Saltar al contenido» y lleva el foco a main', async ({ page }) => {
  await soloLectura(page)
  await page.goto('/portfolio')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.keyboard.press('Tab')
  const salto = page.getByRole('link', { name: 'Saltar al contenido' })
  await expect(salto).toBeFocused()
  await expect(salto).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('main#contenido')).toBeFocused()
  await expect(page).toHaveURL(/\/portfolio$/)
})

test('al navegar con el menú el foco pasa al h1 de la pantalla nueva', async ({ page }) => {
  await soloLectura(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.locator('aside').getByRole('link', { name: 'Historial' }).click()
  await expect(page).toHaveTitle('Historial · CryptoFolio')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
})
