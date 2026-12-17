import { expect, test, type Page } from './base'
import { axeEstable } from './axe'

// Recálculo tras restaurar (#712). El estado se sirve con respuestas
// sintéticas; la prueba contra el backend sustituye todos los datos, así que
// solo corre si se pide con E2E_DESTRUCTIVO=1 y en una base desechable.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const BANNER = 'Recalculando tus ganancias y pérdidas, las cifras no son definitivas.'
const PENDIENTE = 'Cifras pendientes del recálculo'
const RUTAS = ['/', '/portfolio', '/fiscal']

const soloLectura = (page: Page) => page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))

async function conEstado(page: Page, estado: () => object) {
  await soloLectura(page)
  await page.route('**/api/fifo/estado', r => r.fulfill({ json: estado() }))
}

for (const ruta of RUTAS) {
  test(`${ruta} recalculando: aviso con avance, sin cifras; al terminar, desaparece`, async ({ page }) => {
    let listo = false
    await conEstado(page, () => (listo ? { estado: 'ok' } : { estado: 'en-curso', fase: 'fifo', done: 40, total: 100 }))
    // Una consulta de la página que no responde (en CI, /fiscal tarda) no debe retener el aviso.
    await page.route('**/api/fiscal/*/modelo721', () => {})
    await page.goto(ruta)
    await expect(page.getByText(BANNER)).toBeVisible()
    const anuncio = page.locator('[data-anuncio="recalculo"]')
    await expect(anuncio).toHaveText('Recálculo en curso: las cifras no son definitivas.')
    await expect(page.getByRole('progressbar', { name: 'Avance del recálculo' })).toHaveAttribute('aria-valuenow', '40')
    const main = page.getByRole('main')
    await expect(main.getByText(PENDIENTE)).toBeVisible()
    await expect(main.getByText(/€|Sin activos en cartera/)).toHaveCount(0)
    listo = true
    // El sondeo del estado es de 1,5 s: margen de varios ciclos, sin depender de las demás consultas.
    await expect(page.getByText(BANNER)).toHaveCount(0, { timeout: 15_000 })
    await expect(anuncio).toHaveText('Recálculo terminado: las cifras ya son definitivas.')
    await expect(main.getByText(PENDIENTE)).toHaveCount(0)
  })
}

for (const theme of ['dark', 'light'] as const) {
  test(`recálculo fallido: alerta con «Recalcular», sin violaciones de axe (tema ${theme})`, async ({ page }) => {
    await conEstado(page, () => ({ estado: 'fallido' }))
    await page.emulateMedia({ colorScheme: theme })
    await page.goto('/')
    const alerta = page.getByRole('alert').filter({ hasText: 'No se han podido calcular tus ganancias' })
    await expect(alerta.getByRole('button', { name: 'Recalcular las cifras' })).toBeVisible()
    await expect(page.getByRole('main').getByText('No se han podido calcular las cifras')).toBeVisible()
    const r = await (await axeEstable(page)).withTags(WCAG).analyze()
    expect(r.violations).toEqual([])
  })
}

for (const ruta of RUTAS) {
  test(`${ruta} sin respuesta del estado: carga, nunca ceros ni vacíos`, async ({ page }) => {
    await soloLectura(page)
    await page.route('**/api/fifo/estado', () => {})
    await page.goto(ruta)
    const main = page.getByRole('main')
    await expect(main.getByRole('status', { name: 'Cargando las cifras' })).toBeAttached()
    await expect(main.getByText(/€|Sin activos en cartera|Aún no hay/)).toHaveCount(0)
  })
}

test('«Recalcular las cifras»: ocupado mientras corre, aviso si falla y foco al pasar a en curso', async ({ page }) => {
  let estado: object = { estado: 'fallido' }
  let responder: (() => void) | undefined
  await conEstado(page, () => estado)
  await page.route('**/api/fifo/run/stream', async r => {
    await new Promise<void>(res => { responder = res })
    await r.fulfill({ status: 500, json: {} })
  })
  await page.goto('/')
  const boton = page.getByRole('button', { name: 'Recalcular las cifras' })
  await boton.click()
  await expect(boton).toBeDisabled()
  await expect(boton).toHaveAttribute('aria-busy', 'true')
  await expect.poll(() => responder !== undefined).toBe(true)
  responder?.()
  await expect(page.getByText('No se pudo recalcular', { exact: true })).toBeVisible()
  await expect(boton).toBeEnabled()

  await boton.focus()
  await boton.press('Enter')
  estado = { estado: 'en-curso', fase: 'precios', done: 0, total: 0 }
  await expect(page.getByText(BANNER)).toBeVisible()
  await expect(page.locator(':focus')).toContainText(BANNER)
  responder?.()
})

test('en curso: restaurar y volver atrás están deshabilitados', async ({ page }) => {
  await conEstado(page, () => ({ estado: 'en-curso', fase: 'precios', done: 0, total: 0 }))
  await page.route('**/api/settings/backup/snapshots', r => r.fulfill({ json: [
    { id: '00000000-0000-4000-8000-0000000000aa', created_at: '2026-01-02T03:04:05.000Z', schema: 35, counts: { transactions: 1 } },
  ] }))
  await page.route('**/api/settings/backup/auto', r => r.fulfill({ json: {
    available: true, reason: null, settings: { enabled: true, frequencyHours: 24, keep: 5 }, lastFailure: null,
    files: [{ name: 'sintetica.json', size: 1, created_at: '2026-01-02T03:04:05.000Z' }],
  } }))
  await page.goto('/settings?tab=datos')
  await expect(page.getByRole('button', { name: 'Volver al estado anterior' })).toBeDisabled()
  await expect(page.getByRole('button', { name: /^Restaurar la copia del/ })).toBeDisabled()
})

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
