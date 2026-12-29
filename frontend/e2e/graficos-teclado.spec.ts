import { expect, test } from './base'

// Gráficos accesibles con teclado (#749). La serie diaria se sirve con
// `page.route` (no depende del volumen del backend): 46 meses con un depósito
// al inicio de cada uno, que son otros tantos marcadores de aportación.
// Solo lectura.

const MESES = 46
const DIA = 86_400_000

function serie() {
  const hoy = new Date()
  const inicio = Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - MESES + 1, 1)
  const dias = []
  let aportado = 0
  for (let t = inicio, i = 0; t < Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate()); t += DIA, i++) {
    const d = new Date(t)
    const deposito = d.getUTCDate() === 1 ? 100 : 0
    aportado += deposito
    const value = aportado * (1 + 0.0002 * i)
    dias.push({
      date: d.toISOString().slice(0, 10), value, inflow: deposito, outflow: 0, netCapitalFlow: deposito,
      capitalIn: deposito, capitalOut: 0, pnl: value - aportado, pct: 0.01, cumulativePct: ((value - aportado) / aportado) * 100,
      cumulativeDietzPct: 0, cumulativePeakCapitalPct: 0, complete: true, live: false, cost: aportado, eurNet: aportado,
    })
  }
  return dias
}

test.describe('gráficos con teclado (#749)', () => {
  test.beforeEach(async ({ page }) => {
    const days = serie()
    await page.route('**/api/v1/pnl/preparacion', route => route.fulfill({ json: { completo: true, progreso: { listos: 7, total: 7 } } }))
    await page.route('**/api/v1/pnl/daily*', route => route.fulfill({
      json: {
        currency: 'EUR', from: days[0].date, to: days[days.length - 1].date, timezone: 'Europe/Madrid', refreshing: false,
        totalPnl: 0, twrPct: 0, dietzPct: 0, peakCapitalPct: 0, days, today: null,
      },
    }))
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await page.getByTestId('grafico-evolucion').waitFor({ timeout: 20_000 })
  })

  test('los marcadores de aportaciones suman una sola parada de Tab y se recorren con flechas', async ({ page }) => {
    const marcadores = page.locator('[data-testid="grafico-evolucion"] circle[data-marcador]')
    await expect.poll(() => marcadores.count()).toBeGreaterThanOrEqual(30)
    await expect(page.locator('[data-testid="grafico-evolucion"] circle[data-marcador][tabindex="0"]')).toHaveCount(1)

    // Del contenedor del gráfico, un Tab entra al grupo de marcadores y el siguiente sale de él.
    await page.getByTestId('grafico-evolucion').focus()
    await page.keyboard.press('Tab')
    const primero = await page.evaluate(() => document.activeElement?.getAttribute('data-marcador') ?? null)
    expect(primero).not.toBeNull()
    await page.keyboard.press('ArrowRight')
    const segundo = await page.evaluate(() => document.activeElement?.getAttribute('data-marcador') ?? null)
    expect(segundo).not.toBe(primero)
    expect(segundo).not.toBeNull()
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-marcador'))).toBe(false)
  })

  test('el gráfico de evolución lee el punto activo con Alt y las flechas', async ({ page }) => {
    const g = page.getByTestId('grafico-evolucion')
    await expect(g).toHaveAttribute('role', 'group')
    await g.focus()
    const estado = g.getByTestId('punto-activo')
    await expect(estado).toHaveText('')
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(estado).toContainText(/\d{4}/)
    const ultimo = await estado.textContent()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(estado).not.toHaveText(ultimo ?? '')
    await page.keyboard.press('Alt+Home')
    await expect(estado).not.toHaveText(ultimo ?? '')
    // Con Alt el zoom no se mueve.
    await expect(page).not.toHaveURL(/evolucion=/)
  })

  test('la tabla alternativa tiene una fila por punto del gráfico', async ({ page }) => {
    const filas = page.getByTestId('grafico-evolucion').locator('[data-testid="tabla-grafico"] tbody tr')
    await expect.poll(() => filas.count()).toBeGreaterThan(100)
  })
})
