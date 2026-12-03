import { test, expect, type Page } from './base'
import { axeEstable } from './axe'
const S = '/tmp/claude-1000/qa/'
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
async function tema(page: Page, t: 'dark' | 'light') {
  await page.emulateMedia({ colorScheme: t })
  await page.goto('/portfolio')
  await page.evaluate(x => document.documentElement.setAttribute('data-theme', x), t)
}
const fuentes = (page: Page) => page.getByRole('dialog').evaluate(d => {
  const out: { tag: string; txt: string; px: number }[] = []
  const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT); const vistos = new Set<Element>()
  while (w.nextNode()) {
    const n = w.currentNode as Text; const t = (n.textContent ?? '').trim(); const el = n.parentElement
    if (!t || !el || vistos.has(el)) continue
    if (el.closest('svg,kbd,[hidden],.sr-only')) continue
    const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue
    const px = parseFloat(getComputedStyle(el).fontSize); vistos.add(el)
    if (px < 14 && t !== '?') out.push({ tag: el.tagName + '.' + String(el.className).slice(0, 50), txt: t.slice(0, 50), px })
  }
  return out
})
async function axe(page: Page, et: string) {
  const r = await (await axeEstable(page)).withTags(WCAG).include('[role="dialog"]').analyze()
  console.log('AXE', et, r.violations.length, JSON.stringify(r.violations.map(v => ({ id: v.id, n: v.nodes.length, t: v.nodes.slice(0, 3).map(n => n.target.join(' ') + ' :: ' + (n.failureSummary ?? '').slice(0, 200)) }))))
}
for (const v of [{ n: 'esc', w: 1400, h: 900 }, { n: 'mov', w: 390, h: 844 }]) for (const t of ['dark', 'light'] as const) {
  test(`p2 ${v.n} ${t}`, async ({ page }) => {
    await page.setViewportSize({ width: v.w, height: v.h })
    await tema(page, t)
    await expect(page.getByRole('button', { name: 'Nueva operación' }).first()).toBeVisible()
    await page.keyboard.press('n')
    const d = page.getByRole('dialog')
    for (const [tipo, key] of [['compra con eur', 'compra'], ['venta a eur', 'venta']] as const) {
      await d.getByLabel('Buscar tipo de operación').fill(tipo)
      await page.keyboard.press('Enter')
      await expect(d.getByRole('heading', { level: 3, name: 'Qué' })).toBeVisible()
      await page.waitForTimeout(700)
      if (v.n === 'esc' && t === 'dark') {
        console.log('BLOQUES', key, JSON.stringify(await d.getByRole('heading', { level: 3 }).allInnerTexts()))
        const mas = d.getByRole('button', { name: /Más datos/ })
        console.log('MAS aria-expanded', await mas.getAttribute('aria-expanded'), 'campos visibles', await d.locator('#bloque-mas-campos').isVisible())
        await mas.click()
        console.log('MAS campos', JSON.stringify(await d.locator('#bloque-mas-campos label').allInnerTexts()))
        await page.screenshot({ path: `${S}p2-${key}-masabierto.png` })
        await mas.click()
        console.log('LABELS', key, JSON.stringify(await d.locator('label').allInnerTexts()))
        console.log('HELP btns', await d.getByRole('button', { name: /^Ayuda/ }).count(), JSON.stringify(await d.getByRole('button', { name: /^Ayuda|^Qué|^Más/ }).evaluateAll(b => b.map(x => x.getAttribute('aria-label')))))
        console.log('RESUMEN texto', JSON.stringify((await d.locator('aside, [data-testid="resumen-vivo"]').first().innerText().catch(() => 'n/a')).slice(0, 400)))
      }
      await page.screenshot({ path: `${S}p2-${key}-${v.n}-${t}.png` })
      console.log('F2', key, v.n, t, JSON.stringify(await fuentes(page)))
      await axe(page, `p2-${key}-${v.n}-${t}`)
      if (key === 'compra') await d.getByRole('button', { name: /Atrás/ }).click()
    }
  })
}
