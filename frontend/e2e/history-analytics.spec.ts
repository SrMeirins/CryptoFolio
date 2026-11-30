import { expect, test, type Page } from './base'

// Analítica del Historial (#413, #555): pulsar un periodo filtra la lista por
// sus fechas y lo refleja en la URL y en una pastilla con Quitar, la leyenda
// oculta series, los rankings llevan porcentaje y «Ver más». Las estadísticas
// se sirven con page.route (sobre la respuesta real, con el gráfico y los
// rankings sintéticos) para no depender del volumen de datos del backend.

const cats = (o: Record<string, number> = {}) => ({ compras: 0, ventas: 0, otras_salidas: 0, ingresos: 0, transferencias: 0, otros: 0, ...o })
const mes = (periodo: string, compras: number, ventas: number) => ({
  periodo, ops: cats({ compras, ventas }),
  valor: { EUR: cats({ compras: compras * 100, ventas: ventas * 120 }), USD: cats({ compras: compras * 110, ventas: ventas * 130 }) },
})
const ACTIVOS = ['BTC', 'ETH', 'SOL', 'ADA', 'XRP', 'LINK', 'DOT']

async function conAnaliticaSintetica(page: Page) {
  await page.route('**/api/v1/historial/estadisticas*', async route => {
    const respuesta = await route.fetch()
    const stats = await respuesta.json()
    stats.chart = {
      granularity: 'month', from: '2026-01-01', to: '2026-03-01',
      buckets: [mes('2026-01', 2, 1), mes('2026-02', 3, 0), mes('2026-03', 4, 2)],
    }
    stats.top_assets = ACTIVOS.map((asset, i) => ({ asset, ops: 20 - i * 2, volume: { EUR: 1000 - i * 100, USD: 1100 - i * 100 } }))
    stats.fees_by_asset = ACTIVOS.map((asset, i) => ({ asset, ops: 3, amount: 1, value: { EUR: 10 - i, USD: 11 - i } }))
    stats.rankings_total = { ops: 100, fees: { EUR: 100, USD: 110 } }
    await route.fulfill({ response: respuesta, json: stats })
  })
  await page.goto('/history')
  const abrir = page.getByRole('button', { name: /Analítica de actividad/ })
  if (await abrir.getAttribute('aria-expanded') === 'false') await abrir.click()
  return page.locator('#historial-analitica')
}

test('pulsar un periodo filtra la tabla, sale la pastilla y Quitar lo deshace', async ({ page }) => {
  const panel = await conAnaliticaSintetica(page)
  await panel.getByRole('button', { name: /^Filtrar marzo 2026|^Filtrar mar 26: / }).first().click()
  await expect(page).toHaveURL(/[?&]desde=2026-03-01&hasta=2026-03-31/)
  await expect(panel.getByText('Filtrando: marzo 2026')).toBeVisible()
  await expect(panel.getByRole('button', { name: /^Quitar el filtro de mar 26/ })).toHaveAttribute('aria-pressed', 'true')
  await panel.getByRole('button', { name: 'Quitar filtro: marzo 2026' }).click()
  await expect(page).not.toHaveURL(/desde=/)
  await expect(panel.getByText('Filtrando:')).toHaveCount(0)
})

test('un clic en la propia barra filtra la tabla por ese periodo', async ({ page }) => {
  const panel = await conAnaliticaSintetica(page)
  await panel.locator('.recharts-bar-rectangle').first().click()
  await expect(page).toHaveURL(/[?&]desde=2026-01-01&hasta=2026-01-31/)
  await expect(panel.getByText('Filtrando: enero 2026')).toBeVisible()
})

test('con el teclado: Enter en un periodo filtra y otra vez lo quita', async ({ page }) => {
  const panel = await conAnaliticaSintetica(page)
  const periodo = panel.getByRole('button', { name: /^Filtrar [^:]+ \d{2}: / }).first()
  await periodo.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/[?&]desde=\d{4}-\d{2}-01&hasta=\d{4}-\d{2}-\d{2}/)
  await panel.getByRole('button', { name: /^Quitar el filtro de/ }).press('Enter')
  await expect(page).not.toHaveURL(/desde=/)
})

test('el gráfico mide 230 px, con eje visible, y la ayuda al pasar es opaca', async ({ page }) => {
  const panel = await conAnaliticaSintetica(page)
  const caja = await panel.locator('.recharts-responsive-container').boundingBox()
  expect(caja?.height).toBe(230)
  await expect(panel.locator('.recharts-yAxis .recharts-cartesian-axis-tick-value').first()).toBeVisible()
  await expect(panel.locator('.recharts-xAxis .recharts-cartesian-axis-line')).toHaveCount(1)
  await panel.locator('.recharts-bar-rectangle').nth(1).hover()
  const ayuda = panel.getByText('operaciones').first()
  await expect(ayuda).toBeVisible()
  const fondo = await ayuda.evaluate(el => {
    for (let n: Element | null = el; n; n = n.parentElement) {
      const c = getComputedStyle(n).backgroundColor
      if (c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c
    }
    return 'transparent'
  })
  expect(fondo).toMatch(/^rgb\(/)
})

test('la leyenda muestra y oculta series, y la última visible queda fija', async ({ page }) => {
  const panel = await conAnaliticaSintetica(page)
  const leyenda = panel.getByRole('group', { name: 'Categorías del gráfico' })
  const ventas = leyenda.getByRole('button', { name: 'Ventas' })
  const tabla = panel.locator('div.sr-only table')
  await expect(tabla.getByRole('columnheader', { name: 'Ventas' })).toHaveCount(1)
  await ventas.click()
  await expect(ventas).toHaveAttribute('aria-pressed', 'false')
  await expect(tabla.getByRole('columnheader', { name: 'Ventas' })).toHaveCount(0)
  await ventas.click()
  await expect(tabla.getByRole('columnheader', { name: 'Ventas' })).toHaveCount(1)

  for (const nombre of ['Compras', 'Ventas', 'Otras salidas', 'Ingresos', 'Transferencias']) await leyenda.getByRole('button', { name: nombre }).click()
  await expect(leyenda.getByRole('button', { name: 'Otros' })).toBeDisabled()
})

test('los rankings llevan porcentaje y «Ver más» enseña el resto', async ({ page }) => {
  const panel = await conAnaliticaSintetica(page)
  const top = panel.getByRole('button', { name: /^Filtrar [A-Z]+: \d+ compras y ventas/ })
  await expect(top).toHaveCount(5)
  await expect(top.first()).toHaveAccessibleName(/20 %/)
  await panel.getByRole('button', { name: /^Ver más activos/ }).click()
  await expect(top).toHaveCount(7)
  await panel.getByRole('button', { name: 'Ver menos activos' }).click()
  await expect(top).toHaveCount(5)
  await panel.getByRole('button', { name: /^Ver más comisiones/ }).click()
  await expect(panel.getByRole('button', { name: /^Filtrar [A-Z]+: 3 comisiones/ })).toHaveCount(7)
})

test('un clic en un activo del ranking filtra la lista por él', async ({ page }) => {
  const panel = await conAnaliticaSintetica(page)
  await panel.getByRole('button', { name: /^Filtrar BTC: \d+ compras y ventas/ }).click()
  await expect(page).toHaveURL(/activo=BTC/)
})

test('la tabla para lectores de pantalla no ocupa sitio', async ({ page }) => {
  const panel = await conAnaliticaSintetica(page)
  const oculta = panel.locator('div.sr-only').filter({ has: page.locator('caption') })
  const caja = await oculta.boundingBox()
  expect(caja && caja.width <= 1 && caja.height <= 1).toBe(true)
})
