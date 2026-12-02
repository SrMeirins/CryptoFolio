import { test, expect } from '@playwright/test'
const consola: string[] = []
test.beforeEach(({ page }) => {
  page.on('console', m => { if (m.type() === 'error') consola.push(m.text()) })
  page.on('pageerror', e => consola.push('PAGEERR ' + e.message))
})
async function desborde(page: any, tag: string) {
  const r = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
    dlg: (() => { const d = document.querySelector('[role=dialog]') as HTMLElement | null; return d ? { sw: d.scrollWidth, cw: d.clientWidth } : null })() }))
  console.log('DESBORDE', tag, JSON.stringify(r))
}
test('c1 c2 botones atajo buscador', async ({ page }) => {
  await page.goto('/portfolio')
  const btns = await page.getByRole('button', { name: 'Nueva operación' }).count()
  console.log('C1 botones barra portfolio', btns)
  await page.screenshot({ path: '/tmp/claude-1000/qa-topbar.png' })
  await page.goto('/history')
  console.log('C1 botones history', await page.getByRole('button', { name: /Nueva operación/ }).count())
  await page.screenshot({ path: '/tmp/claude-1000/qa-history.png' })
  // N con dialogo abierto / escribiendo
  await page.getByRole('heading', { level: 1 }).first().click()
  await page.keyboard.press('n')
  const dlg = page.getByRole('dialog')
  await expect(dlg).toBeVisible()
  const buscador = dlg.getByLabel('Buscar tipo de operación')
  await buscador.fill('')
  await page.keyboard.press('n')
  console.log('C1 buscador tras n:', await buscador.inputValue(), 'dialogs', await page.getByRole('dialog').count())
  // reciente
  await buscador.fill('')
  await desborde(page, 'paso1-1400')
  await page.screenshot({ path: '/tmp/claude-1000/qa-paso1.png' })
  // flechas
  await buscador.press('ArrowDown')
  console.log('C5 foco tras ArrowDown', await page.evaluate(() => document.activeElement?.getAttribute('data-tipo')))
  await page.keyboard.press('ArrowDown')
  console.log('C5 foco 2', await page.evaluate(() => document.activeElement?.getAttribute('data-tipo')))
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp')
  console.log('C5 foco vuelve buscador', await page.evaluate(() => document.activeElement?.id))
  // grupos
  for (const g of ['Compras', 'Ventas', 'Movimientos', 'Ingresos']) {
    await dlg.getByRole('button', { name: g, exact: true }).click()
    const t = await dlg.locator('button[data-tipo]').evaluateAll(els => els.map(e => e.getAttribute('data-tipo')))
    console.log('C2 grupo', g, t.join(','))
  }
  await dlg.getByRole('button', { name: 'Todos', exact: true }).click()
  await buscador.fill('perdida'); console.log('C2 perdida', await dlg.locator('button[data-tipo]').evaluateAll(els => els.map(e => e.getAttribute('data-tipo'))))
  await buscador.fill('transferencia'); console.log('C2 transf', await dlg.locator('button[data-tipo]').first().innerText())
  await buscador.fill('compra'); console.log('C2 compra', (await dlg.locator('button[data-tipo]').allInnerTexts()).map(s=>s.replace(/\n/g,' / ')))
  await buscador.fill('venta'); console.log('C2 venta', (await dlg.locator('button[data-tipo]').allInnerTexts()).map(s=>s.replace(/\n/g,' / ')))
  // Enter elige primero
  await buscador.fill('staking'); await page.keyboard.press('Enter')
  console.log('C5 enter ->', await page.locator('[role=dialog] ol li[aria-current]').innerText(), await dlg.locator('span.ml-auto').innerText())
  // recientes
  await page.keyboard.press('Alt+ArrowLeft')
  console.log('C5 alt+left -> paso', await page.locator('[role=dialog] ol li[aria-current]').innerText())
  console.log('C2 recientes', await dlg.getByRole('heading', { name: 'Recientes' }).count(), await dlg.locator('#tipos-recientes + div').allInnerTexts())
  await page.keyboard.press('Escape')
  console.log('C5 esc dialogs', await page.getByRole('dialog').count())
  console.log('CONSOLA', JSON.stringify(consola))
})
