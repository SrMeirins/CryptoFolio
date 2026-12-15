import { expect, test } from './base'
import { axeEstable } from './axe'

// Operaciones valoradas sin precio (#706): Fiscal avisa con el recuento y, a
// petición, lista las operaciones enlazadas a su fila de Historial. Recuento y
// detalle sintéticos servidos con page.route: no depende de los datos del
// backend. Solo lectura: se bloquea cualquier petición que no sea GET.

const ANIO = 2025
const OPERACIONES = [
  { id: '00000000-0000-4000-8000-000000000706', fecha: '2025-02-01', tipo: 'STAKING_REWARD', activos: ['BBB'] },
  { id: '00000000-0000-4000-8000-000000000707', fecha: '2025-03-15', tipo: 'GIFT_SENT', activos: ['AAA'] },
]

async function simular(page: import('@playwright/test').Page, total: number) {
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/fiscal/years', r => r.fulfill({ json: [ANIO] }))
  await page.route(`**/api/fiscal/${ANIO}/summary`, async r => {
    const real = await r.fetch()
    r.fulfill({ response: real, json: { ...(await real.json()), operacionesSinPrecio: total } })
  })
  await page.route(`**/api/fiscal/${ANIO}/sin-precio`, r => r.fulfill({ json: total ? OPERACIONES : [] }))
}

test('el aviso da el recuento y enlaza cada operación a Historial', async ({ page }) => {
  await simular(page, 2)
  await page.goto(`/fiscal?anio=${ANIO}`)

  const aviso = page.locator('[data-notice="aviso"]').filter({ hasText: '2 operaciones valoradas a 0 € por falta de precio' })
  await expect(aviso).toBeVisible({ timeout: 15_000 })
  await expect(aviso).toContainText(`las cifras de ${ANIO} son provisionales`)

  const boton = aviso.getByRole('button', { name: 'Ver las operaciones' })
  await expect(boton).toHaveAttribute('aria-expanded', 'false')
  await boton.click()
  await expect(aviso.getByRole('button', { name: 'Ocultar las operaciones' })).toHaveAttribute('aria-expanded', 'true')
  const lista = aviso.getByRole('list', { name: 'Operaciones valoradas sin precio' })
  await expect(lista.getByRole('link')).toHaveCount(2)
  const enlace = lista.getByRole('link', { name: 'Ver en Historial: Staking de BBB del 1 feb 2025' })
  await expect(enlace).toHaveAttribute('href', `/history?tx=${OPERACIONES[0].id}`)

  // Sigue en Operaciones: el aviso no bloquea la vista.
  await page.goto(`/fiscal?vista=operaciones&anio=${ANIO}`)
  await expect(page.locator('[data-notice="aviso"]').filter({ hasText: 'valoradas a 0 € por falta de precio' })).toBeVisible({ timeout: 15_000 })
})

test('si el detalle no carga, el aviso lo dice y permite reintentar', async ({ page }) => {
  await simular(page, 2)
  let fallar = true
  await page.route(`**/api/fiscal/${ANIO}/sin-precio`, r => (fallar ? r.fulfill({ status: 500, json: { error: 'x' } }) : r.fulfill({ json: OPERACIONES })))
  await page.goto(`/fiscal?anio=${ANIO}`)
  const aviso = page.locator('[data-notice="aviso"]').filter({ hasText: 'valoradas a 0 € por falta de precio' })
  await aviso.getByRole('button', { name: 'Ver las operaciones' }).click({ timeout: 15_000 })
  await expect(aviso.getByText('No se pudieron cargar las operaciones sin precio')).toBeVisible()
  fallar = false
  await aviso.getByRole('button', { name: 'Reintentar' }).click()
  await expect(aviso.getByRole('list', { name: 'Operaciones valoradas sin precio' }).getByRole('link')).toHaveCount(2)
})

test('sin operaciones sin precio no hay aviso', async ({ page }) => {
  await simular(page, 0)
  const resumen = page.waitForResponse(r => r.url().endsWith(`/api/fiscal/${ANIO}/summary`))
  await page.goto(`/fiscal?anio=${ANIO}`)
  await resumen
  await expect(page.getByRole('heading', { level: 1, name: 'Fiscal' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(/valoradas? a 0 € por falta de precio/)).toHaveCount(0)
})

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

for (const theme of ['dark', 'light'] as const) {
  test(`el aviso desplegado sin violaciones de axe (tema ${theme})`, async ({ page }) => {
    // En CI, sin precios, el aviso sale en todas las vistas de Fiscal: su enlace
    // a Ajustes, dentro del texto, tiene que distinguirse sin color (link-in-text-block).
    await simular(page, 2)
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await page.goto(`/fiscal?anio=${ANIO}`)
    const aviso = page.locator('[data-notice="aviso"]').filter({ hasText: 'valoradas a 0 € por falta de precio' })
    await aviso.getByRole('button', { name: 'Ver las operaciones' }).click({ timeout: 15_000 })
    await expect(aviso.getByRole('list', { name: 'Operaciones valoradas sin precio' }).getByRole('link')).toHaveCount(2)
    const r = await (await axeEstable(page)).withTags(WCAG).include('[data-notice="aviso"]').analyze()
    expect(r.violations.map(x => `${x.id}: ${x.nodes.map(n => n.target.join(' ')).join(' | ')}`)).toEqual([])
  })
}
