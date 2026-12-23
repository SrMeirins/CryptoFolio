import { expect, test, type Page } from './base'
import { esperarEstable, esperarPaginaAsentada } from './espera'

// Prueba de humo de consola (#201): ninguna vista debe escribir errores ni
// avisos en la consola del navegador, ni lanzar excepciones no capturadas.

function watchConsole(page: Page): string[] {
  const problems: string[] = []
  page.on('console', msg => {
    if (msg.type() === 'error' || msg.type() === 'warning') problems.push(`[${msg.type()}] ${msg.text()}`)
  })
  page.on('pageerror', err => problems.push(`[pageerror] ${err.message}`))
  return problems
}

/**
 * Pantalla asentada: red en calma y sin problemas nuevos durante un margen, para
 * no perder los errores tardíos que la prueba de humo existe para ver.
 */
async function settle(page: Page, problems: string[]) {
  await esperarPaginaAsentada(page)
  await esperarEstable(() => problems, 1_000)
}

// Cada vista con un elemento propio que indica que ya pintó su contenido.
const VIEWS: Array<[string, { level: number; name: string | RegExp }]> = [
  ['/', { level: 1, name: 'Dashboard' }], ['/portfolio', { level: 1, name: 'Portfolio' }],
  ['/fiscal', { level: 2, name: /^Resumen del ejercicio/ }], ['/import', { level: 1, name: /\S/ }], ['/history', { level: 1, name: /\S/ }],
  ['/settings?tab=wallets', { level: 2, name: /^Wallets/ }], ['/settings?tab=assets', { level: 2, name: 'Activos y precios' }],
  ['/settings?tab=fiscal', { level: 2, name: 'Fiscal' }], ['/settings?tab=datos', { level: 2, name: 'Datos' }],
  ['/settings?tab=general', { level: 2, name: 'General' }],
]

for (const [path, titulo] of VIEWS) {
  test(`sin errores ni avisos en la consola: ${path}`, async ({ page }) => {
    const problems = watchConsole(page)
    await page.goto(path)
    await expect(page.getByRole('heading', titulo)).toBeVisible()
    await settle(page, problems)
    expect(problems).toEqual([])
  })
}

test('interacciones principales sin errores ni avisos', async ({ page }) => {
  const problems = watchConsole(page)

  await page.goto('/')
  await settle(page, problems)
  await page.getByRole('radio', { name: /USD/ }).first().click()
  // Dos selectores de rango en el Dashboard (Evolución y P&L diario, #511): cada uno por su grupo.
  await page.getByRole('group', { name: 'Rango del gráfico de evolución' }).getByRole('radio', { name: 'Últimos 7 días' }).click()
  await page.getByRole('group', { name: 'Rango del P&L diario' }).getByRole('radio', { name: 'Toda la historia' }).click()
  await page.getByRole('radio', { name: 'Valor' }).click()
  await settle(page, problems)
  await page.getByRole('radio', { name: /EUR/ }).first().click()

  await page.goto('/fiscal')
  await settle(page, problems)
  // Las tarjetas de ejercicio (#536); las filas de la comparativa abren Operaciones (#539).
  for (const year of await page.getByRole('tablist', { name: 'Ejercicios fiscales' }).getByRole('tab').all()) {
    await year.click()
    await settle(page, problems)
  }

  await page.goto('/history')
  await settle(page, problems)
  await page.getByText('Analítica de actividad').click()
  await settle(page, problems)

  expect(problems).toEqual([])
})
