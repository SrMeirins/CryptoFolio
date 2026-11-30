import { expect, test } from './base'
import { axeEstable } from './axe'

// Tarjetas del Dashboard con StatCard (#412): cada KPI lleva a su destino y
// Mejor día del P&L diario abre su detalle. Solo lectura.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

test('Valor, Coste y P&L llevan a Portfolio', async ({ page }) => {
  for (const title of ['Valor', 'Coste', 'P&L no realizado']) {
    await page.goto('/')
    await page.getByRole('button', { name: new RegExp(`^${title.replace('&', '\\&')}: .*Ver el inventario en Portfolio$`) }).click()
    await expect(page).toHaveURL(/\/portfolio$/)
  }
})

test('Rentabilidad baja al gráfico de evolución y le pasa el foco', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('button', { name: /^Rentabilidad: .*Ir al gráfico de evolución$/ }).click()
  await expect(page.getByRole('region', { name: 'Evolución de la cartera' })).toBeFocused()
})

test('EUR neto abre el Historial con la tarjeta Retirado', async ({ page }) => {
  await page.goto('/')
  const card = page.getByRole('button', { name: /^(EUR neto|Neto aportado): .*Ver las retiradas en el Historial$/ })
  await card.waitFor({ timeout: 15_000 }).catch(() => {})
  test.skip(await card.count() === 0, 'Sin flujo de fiat en estos datos')
  await card.click()
  await expect(page).toHaveURL(/\/history\?tarjeta=retirado$/)
  await expect(page.getByRole('button', { name: /^Retirado: .*Quitar el filtro/ })).toHaveAttribute('aria-pressed', 'true')
})

for (const theme of ['dark', 'light'] as const) {
  test(`Mejor día del periodo abre su detalle en el calendario, sin violaciones de axe (tema ${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await page.goto('/?pnl-diario=todo')
    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme)
    // Desde #511, la tira del periodo del P&L diario: lleva al día en el calendario.
    const best = page.getByRole('button', { name: 'Ver Mejor día en el calendario' })
    await best.waitFor({ timeout: 15_000 }).catch(() => {})
    test.skip(await best.count() === 0, 'Sin días cerrados en verde con estos datos')
    await best.click()
    await expect(page.getByRole('region', { name: /^Detalle del / })).toBeVisible()
    await page.mouse.move(0, 0)
    await page.waitForTimeout(300)
    const { violations } = await (await axeEstable(page)).withTags(WCAG).analyze()
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([])
  })
}

// Fechas fijas (#654): estabilizan el año y qué meses son futuros; el contraste de la etiqueta con el calor máximo lo garantiza heatContrast.test.ts.
const FECHAS = ['2026-11-29T12:00:00Z', '2026-03-15T12:00:00Z']

for (const theme of ['dark', 'light'] as const) for (const fecha of FECHAS) {
  test(`vista Año del P&L diario sin violaciones de axe (tema ${theme}, ${fecha.slice(0, 10)})`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(fecha))
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await page.goto('/')
    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme)
    const year = page.getByRole('radio', { name: 'Año', exact: true })
    await year.waitFor({ timeout: 15_000 }).catch(() => {})
    test.skip(await year.count() === 0, 'Calendario aún sin históricos')
    await year.click()
    await expect(year).toHaveAttribute('aria-checked', 'true')
    // Al pulsar, la página se desplaza y el ratón puede quedar sobre el mapa de
    // movimientos, que atenúa el resto: se aparta para medir el estado de reposo.
    await page.mouse.move(0, 0)
    await page.waitForTimeout(400)
    const { violations } = await (await axeEstable(page)).withTags(WCAG).analyze()
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([])
  })
}
