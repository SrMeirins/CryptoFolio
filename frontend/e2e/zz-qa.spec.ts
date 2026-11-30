import { test, expect, type Page } from './base'
import { axeEstable } from './axe'

async function abrir(page: Page, url = '/history') {
  await page.goto(url)
  const b = page.getByRole('button', { name: /Analítica de actividad/ })
  await b.waitFor()
  if (await b.getAttribute('aria-expanded') === 'false') await b.click()
  const p = page.locator('#historial-analitica')
  await p.locator('.recharts-bar-rectangle').first().waitFor()
  return p
}
const log = (...a: unknown[]) => console.log('QA>', ...a)

for (const scheme of ['dark', 'light'] as const) {
  test(`1 grafico y axe ${scheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    const p = await abrir(page)
    log(scheme, 'data-theme', await page.evaluate(() => document.documentElement.getAttribute('data-theme')))
    const h = (await p.locator('.recharts-responsive-container').boundingBox())?.height
    log(scheme, 'altura', h, 'ticksY', await p.locator('.recharts-yAxis .recharts-cartesian-axis-tick-value').count(),
      'ejeX', await p.locator('.recharts-xAxis .recharts-cartesian-axis-line').count(), 'barras', await p.locator('.recharts-bar-rectangle').count())
    const r = await (await axeEstable(page)).include('#historial-analitica').withTags(['wcag2a', 'wcag2aa']).analyze()
    log(scheme, 'axe violaciones', JSON.stringify(r.violations.map(v => ({ id: v.id, n: v.nodes.map(n => n.html.slice(0, 120) + ' :: ' + (n.any[0]?.message ?? '')) }))))
    await page.screenshot({ path: `/tmp/claude-1000/qa-${scheme}.png`, fullPage: false })
  })
}

test('2 hover', async ({ page }) => {
  const p = await abrir(page)
  const n = await p.locator('.recharts-bar-rectangle').count()
  const bar = p.locator('.recharts-bar-rectangle').nth(Math.floor(n / 3))
  await bar.hover()
  await page.waitForTimeout(400)
  const tip = p.getByText(/operaci(ón|ones)/).first()
  log('tooltip visible', await tip.isVisible(), (await tip.textContent())?.slice(0, 80))
  const fondo = await tip.evaluate(el => { for (let n: Element | null = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (c !== 'rgba(0, 0, 0, 0)') return c } return 'none' })
  log('fondo tooltip', fondo)
  const ops = await p.locator('.recharts-bar-rectangle path, .recharts-bar-rectangle').evaluateAll(els => els.map(e => getComputedStyle(e as Element).fillOpacity).slice(0, 400))
  const hasta = await p.locator('.recharts-bar-rectangle path').evaluateAll(els => [...new Set(els.map(e => getComputedStyle(e).fillOpacity))])
  log('fillOpacity distintas', JSON.stringify(hasta), 'cursor rect', await p.locator('.recharts-tooltip-cursor').count())
  await page.screenshot({ path: '/tmp/claude-1000/qa-hover.png' })
  void ops
})

test('3 click filtra', async ({ page }) => {
  const p = await abrir(page)
  const n = await p.locator('.recharts-bar-rectangle').count()
  log('url inicial', page.url(), 'barras', n)
  await p.locator('.recharts-bar-rectangle').nth(Math.floor(n / 3)).click()
  await page.waitForTimeout(800)
  log('url tras clic', page.url())
  const pill = p.getByText(/^Filtrando:/)
  log('pastilla', await pill.count(), await pill.first().textContent().catch(() => null))
  log('filas tabla', await page.locator('tbody tr').count())
  await page.screenshot({ path: '/tmp/claude-1000/qa-filtro.png' })
  await p.getByRole('button', { name: /^Quitar filtro:/ }).click()
  await page.waitForTimeout(500)
  log('url tras Quitar', page.url(), 'pastilla', await p.getByText(/^Filtrando:/).count())
})

test('4 leyenda', async ({ page }) => {
  const p = await abrir(page)
  const g = p.getByRole('group', { name: 'Categorías del gráfico' })
  const btns = g.getByRole('button')
  const n = await btns.count()
  log('leyenda botones', n, JSON.stringify(await btns.allTextContents()))
  const nbars = () => p.locator('.recharts-bar').count()
  log('series iniciales', await nbars())
  await btns.nth(0).click()
  log('tras ocultar 1: series', await nbars(), 'pressed', await btns.nth(0).getAttribute('aria-pressed'))
  await btns.nth(0).click()
  log('tras mostrar: series', await nbars())
  for (let i = 0; i < n - 1; i++) await btns.nth(i).click()
  log('tras ocultar n-1: series', await nbars(), 'disabled ultima', await btns.nth(n - 1).isDisabled())
  await btns.nth(n - 1).click({ force: true }).catch(() => {})
  log('tras intentar ocultar ultima: series', await nbars())
})

test('5-6 pastillas y rankings', async ({ page }) => {
  const p = await abrir(page)
  const txt = await p.locator('div.grid.grid-cols-1').innerText()
  log('rankings texto', JSON.stringify(txt.slice(0, 900)))
  const vm = p.getByRole('button', { name: /^Ver más/ })
  log('ver mas count', await vm.count())
  const filasAntes = await p.locator('button[aria-label^="Filtrar "][aria-label*="del total"], button[aria-label^="Filtrar "][aria-label*="compras"]').count()
  if (await vm.count()) {
    await vm.first().click()
    log('filas visibles antes/despues', filasAntes, await p.locator('button[aria-label^="Filtrar "][aria-label*="compras"]').count(), 'boton ahora', await p.getByRole('button', { name: /^Ver menos/ }).count())
    await p.getByRole('button', { name: /^Ver menos/ }).first().click()
    log('tras Ver menos', await p.locator('button[aria-label^="Filtrar "][aria-label*="compras"]').count())
  }
  const chips = await p.evaluate(() => [...document.querySelectorAll('#historial-analitica span')].filter(s => /rounded/.test(s.className) && /border|bg-/.test(s.className)).map(s => s.textContent?.trim()).slice(0, 10))
  log('pastillas', JSON.stringify(chips), 'cabecera chips', JSON.stringify(await page.getByRole('button', { name: /Analítica de actividad/ }).innerText()))
  await page.screenshot({ path: '/tmp/claude-1000/qa-rank.png', fullPage: true })
})

test('7 valor y anual', async ({ page }) => {
  const p = await abrir(page, '/history?desde=2018-01-01&hasta=2026-12-31')
  log('url', page.url(), 'titulo', await p.locator('p.uppercase, span.uppercase').first().textContent())
  log('barras', await p.locator('.recharts-bar-rectangle').count(), 'botones periodo', JSON.stringify(await p.getByRole('button', { name: /^(Filtrar|Quitar el filtro de) / }).evaluateAll(e => e.map(x => x.getAttribute('aria-label')))).slice(0, 400))
  await p.getByRole('button', { name: 'Valor' }).click()
  await page.waitForTimeout(500)
  log('modo valor titulo', await p.locator('span.uppercase').first().textContent(), 'ticksY', JSON.stringify(await p.locator('.recharts-yAxis .recharts-cartesian-axis-tick-value').allTextContents()))
  await p.locator('.recharts-bar-rectangle').first().hover()
  await page.waitForTimeout(300)
  log('tooltip valor', JSON.stringify((await p.locator('.recharts-tooltip-wrapper').innerText()).slice(0, 300)))
  const r = await (await axeEstable(page)).include('#historial-analitica').withTags(['wcag2a', 'wcag2aa']).analyze()
  log('axe valor', r.violations.length)
  await p.locator('.recharts-bar-rectangle').first().click()
  await page.waitForTimeout(600)
  log('url tras clic anual', page.url(), await p.getByText(/^Filtrando:/).first().textContent().catch(() => null))
  await page.screenshot({ path: '/tmp/claude-1000/qa-anual.png' })
})
