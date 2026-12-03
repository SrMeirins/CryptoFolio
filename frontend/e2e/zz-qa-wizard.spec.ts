import { test, expect, type Page } from './base'
import { axeEstable } from './axe'
const S = '/tmp/claude-1000/qa/'
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

async function tema(page: Page, t: 'dark' | 'light') {
  await page.emulateMedia({ colorScheme: t })
  await page.goto('/portfolio')
  await page.evaluate(x => document.documentElement.setAttribute('data-theme', x), t)
}
async function abrir(page: Page) {
  const b = page.getByRole('button', { name: 'Nueva operación' }).first()
  await expect(b).toBeVisible()
  await page.keyboard.press('n')
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('dialog').getByLabel('Buscar tipo de operación')).toBeVisible()
}
const fuentes = (page: Page) => page.getByRole('dialog').evaluate(d => {
  const out: { tag: string; txt: string; px: number }[] = []
  const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT)
  const vistos = new Set<Element>()
  while (w.nextNode()) {
    const n = w.currentNode as Text; const t = (n.textContent ?? '').trim(); const el = n.parentElement
    if (!t || !el || vistos.has(el)) continue
    if (el.closest('svg,kbd,[hidden]')) continue
    const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden') continue
    if (el.closest('.sr-only')) continue
    const px = parseFloat(cs.fontSize); vistos.add(el)
    if (px < 14) out.push({ tag: el.tagName + '.' + String(el.className).slice(0, 40), txt: t.slice(0, 40), px })
  }
  return out
})
async function axe(page: Page, et: string) {
  const r = await (await axeEstable(page)).withTags(WCAG).include('[role="dialog"]').analyze()
  console.log('AXE', et, r.violations.length, JSON.stringify(r.violations.map(v => ({ id: v.id, n: v.nodes.length, imp: v.impact, t: v.nodes.slice(0, 3).map(n => n.target.join(' ') + ' :: ' + (n.failureSummary ?? '').slice(0, 160)) }))))
}
const vistas = [
  { n: 'esc', w: 1400, h: 900 }, { n: 'mov', w: 390, h: 844 },
]
for (const v of vistas) for (const t of ['dark', 'light'] as const) {
  test(`paso1-2 ${v.n} ${t}`, async ({ page }) => {
    await page.setViewportSize({ width: v.w, height: v.h })
    await tema(page, t)
    await abrir(page)
    const d = page.getByRole('dialog')
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${S}p1-${v.n}-${t}.png` })
    console.log('F1', v.n, t, JSON.stringify(await fuentes(page)))
    await axe(page, `p1-${v.n}-${t}`)
    if (v.n === 'esc' && t === 'dark') {
      console.log('GRUPOS', JSON.stringify(await d.getByRole('heading', { level: 3 }).allInnerTexts()))
      console.log('FILTROS', JSON.stringify(await d.getByRole('group', { name: 'Filtrar por grupo' }).getByRole('button').allInnerTexts()))
      console.log('TARJETAS', await d.locator('button[data-tipo]').count(), JSON.stringify(await d.locator('button[data-tipo]').first().innerText()))
      // descripciones largas visibles?
      const largos = await d.locator('button[data-tipo]').evaluateAll(bs => bs.map(b => (b.textContent ?? '').length).filter(l => l > 60))
      console.log('TARJETA_LARGA', JSON.stringify(largos))
      // ? por teclado
      const q = d.getByRole('button', { name: /^Ayuda sobre/ }).first()
      await q.focus(); await page.waitForTimeout(300)
      console.log('Q_FOCUS visible tooltip', JSON.stringify(await page.locator('[role="tooltip"]').allInnerTexts()))
      await page.screenshot({ path: `${S}p1-tooltip-${t}.png` })
      await page.keyboard.press('Escape'); console.log('Q Esc deja dialogo?', await d.isVisible())
      // flechas
      await d.getByLabel('Buscar tipo de operación').focus()
      await page.keyboard.press('ArrowDown')
      const f1 = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.tipo)
      await page.keyboard.press('ArrowRight'); const f2 = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.tipo)
      await page.keyboard.press('ArrowDown'); const f3 = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.tipo)
      await page.keyboard.press('ArrowUp'); const f4 = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.tipo)
      console.log('FLECHAS', f1, f2, f3, f4)
      // intro en buscador
      await d.getByLabel('Buscar tipo de operación').fill('venta')
      const primero = await d.locator('button[data-tipo]').first().getAttribute('data-tipo')
      await page.keyboard.press('Enter')
      await expect(d.getByRole('heading', { level: 3, name: 'Qué' })).toBeVisible()
      console.log('INTRO eligio primero=', primero, 'titulo chip=', await d.locator('span.ml-auto').innerText())
    }
  })
}
