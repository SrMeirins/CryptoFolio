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

  test('con el gráfico acercado, flechas e Inicio sobre un marcador no mueven el zoom ni sueltan el foco', async ({ page }) => {
    const g = page.getByTestId('grafico-evolucion')
    await g.focus()
    await page.keyboard.press('+')
    await expect(page).toHaveURL(/evolucion=/)
    const url = page.url()
    const ejeX = () => g.locator('.recharts-xAxis').first().textContent()
    const eje = await ejeX()
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.getAttribute('role'))).toBe('button')
    for (const tecla of ['ArrowRight', 'ArrowRight', 'ArrowLeft', 'Home', 'End']) {
      await page.keyboard.press(tecla)
      expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-marcador'))).toBe(true)
    }
    await page.keyboard.press('Home')
    expect(page.url()).toBe(url)
    expect(await ejeX()).toBe(eje)
  })

  test('recuento de paradas de Tab: los marcadores aportan una sola', async ({ page }) => {
    const marcadores = page.locator('[data-testid="grafico-evolucion"] circle[data-marcador]')
    await expect.poll(() => marcadores.count()).toBeGreaterThanOrEqual(30)
    const total = await marcadores.count()
    // Tab real desde el principio de la página hasta volver a empezar (o 400 pulsaciones).
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    const vistos = new Set<string>()
    let paradasMarcador = 0
    for (let i = 0; i < 400; i++) {
      await page.keyboard.press('Tab')
      const info = await page.evaluate(() => {
        const a = document.activeElement
        if (!a || a === document.body) return null
        const ruta: string[] = []
        for (let e: Element | null = a; e && e !== document.body; e = e.parentElement) ruta.push(`${e.tagName}${Array.from(e.parentElement?.children ?? []).indexOf(e)}`)
        return { id: ruta.join('/'), marcador: a.hasAttribute('data-marcador') }
      })
      if (!info || vistos.has(info.id)) break
      vistos.add(info.id)
      if (info.marcador) paradasMarcador++
    }
    expect(paradasMarcador).toBe(1)
    // Antes cada marcador era una parada: con N marcadores el Dashboard tendría N - 1 más.
    console.log(`Paradas de Tab del Dashboard: ${vistos.size} (con ${total} marcadores, antes ${vistos.size + total - 1})`)
    expect(vistos.size).toBeGreaterThan(5)
  })
})
