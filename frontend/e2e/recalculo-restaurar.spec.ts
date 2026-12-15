import { expect, test, type Page } from './base'
import { axeEstable } from './axe'

// Recálculo tras restaurar (#712). El estado se sirve con respuestas
// sintéticas; la prueba contra el backend sustituye todos los datos, así que
// solo corre si se pide con E2E_DESTRUCTIVO=1 y en una base desechable.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const BANNER = 'Recalculando tus ganancias y pérdidas, las cifras no son definitivas.'
const PENDIENTE = 'Cifras pendientes del recálculo'
const RUTAS = ['/', '/portfolio', '/fiscal']

async function conEstado(page: Page, estado: () => object) {
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/fifo/estado', r => r.fulfill({ json: estado() }))
}

for (const ruta of RUTAS) {
  test(`${ruta} recalculando: aviso con avance, sin cifras; al terminar, desaparece`, async ({ page }) => {
    let listo = false
    await conEstado(page, () => (listo ? { estado: 'ok' } : { estado: 'en-curso', fase: 'fifo', done: 40, total: 100 }))
    await page.goto(ruta)
    await expect(page.getByText(BANNER)).toBeVisible()
    await expect(page.getByRole('progressbar', { name: 'Avance del recálculo' })).toHaveAttribute('aria-valuenow', '40')
    const main = page.getByRole('main')
    await expect(main.getByText(PENDIENTE)).toBeVisible()
    await expect(main.getByText(/€|Sin activos en cartera/)).toHaveCount(0)
    listo = true
    await expect(page.getByText(BANNER)).toHaveCount(0)
    await expect(main.getByText(PENDIENTE)).toHaveCount(0)
  })
}

for (const theme of ['dark', 'light'] as const) {
  test(`recálculo fallido: alerta con «Recalcular», sin violaciones de axe (tema ${theme})`, async ({ page }) => {
    await conEstado(page, () => ({ estado: 'fallido' }))
    await page.emulateMedia({ colorScheme: theme })
    await page.goto('/')
    const alerta = page.getByRole('alert').filter({ hasText: 'El recálculo no ha terminado' })
    await expect(alerta.getByRole('button', { name: 'Recalcular' })).toBeVisible()
    await expect(page.getByRole('main').getByText(PENDIENTE)).toBeVisible()
    const r = await (await axeEstable(page)).withTags(WCAG).analyze()
    expect(r.violations).toEqual([])
  })
}

test('restaurar por API una copia: responde sin esperar y acaba mostrando las cifras', async ({ page, request }) => {
  test.skip(!process.env.E2E_DESTRUCTIVO, 'Sustituye todos los datos: solo con E2E_DESTRUCTIVO=1 en una base desechable')
  test.setTimeout(600_000)
  const copia = await (await request.post('/api/settings/backup', { data: {} })).json()
  // Sin caché de precios, como en un equipo nuevo.
  await request.delete('/api/settings/price-cache', { data: { confirm: true } })
  const res = await request.post('/api/settings/backup/restore', { data: { backup: copia, confirm: true } })
  expect(res.ok()).toBe(true)
  expect((await (await request.get('/api/fifo/estado')).json()).estado).toBe('en-curso')
  await page.goto('/portfolio')
  await expect(page.getByText(BANNER)).toBeVisible()
  await expect(page.getByRole('main').getByText(PENDIENTE)).toBeVisible()
  await expect(page.getByText(BANNER)).toHaveCount(0, { timeout: 540_000 })
  await expect(page.getByRole('main').getByText(PENDIENTE)).toHaveCount(0)
  await expect(page.getByRole('main').getByText('Sin activos en cartera')).toHaveCount(0)
  expect((await (await request.get('/api/settings/stats')).json()).fifoLots).toBeGreaterThan(0)
})
