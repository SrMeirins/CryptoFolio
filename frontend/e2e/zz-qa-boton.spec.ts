import { test, expect } from './base'
const S = '/tmp/claude-1000/qa/'
const props = ['color','backgroundColor','fontSize','fontWeight','height','width','paddingLeft','paddingRight','borderRadius','gap','display']
async function info(page: any, loc: any) {
  return loc.evaluate((el: Element, props: string[]) => {
    const cs = getComputedStyle(el); const o: any = {}
    for (const p of props) o[p] = (cs as any)[p]
    const svg = el.querySelector('svg'); o.icon = svg ? svg.getAttribute('class') : null
    o.text = el.textContent; o.aria = el.getAttribute('aria-label'); o.cls = el.className
    return o
  }, props)
}
test('botones', async ({ page }) => {
  const res: any = {}
  for (const ruta of ['/portfolio', '/history', '/import']) {
    await page.goto(ruta)
    const b = page.getByRole('button', { name: 'Nueva operación' })
    await expect(b.first()).toBeVisible()
    const n = await b.count()
    res[ruta] = { n }
    for (let i = 0; i < n; i++) { res[ruta][i] = await info(page, b.nth(i)); res[ruta][i].vis = await b.nth(i).isVisible() }
    for (let i = 0; i < n; i++) { await b.nth(i).focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); res[ruta][i].focus = await b.nth(i).evaluate((e: Element) => { const c = getComputedStyle(e); return c.outlineStyle + ' ' + c.outlineWidth + ' ' + c.outlineColor + ' | ' + c.boxShadow }); await b.nth(i).screenshot({ path: `${S}btn-${ruta.replace('/','')}-${i}-focus.png` }) }
  }
  console.log(JSON.stringify(res, null, 1))
  // movil
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/portfolio')
  const b = page.getByRole('button', { name: 'Nueva operación' })
  await expect(b.first()).toBeVisible()
  const n = await b.count(); const m: any[] = []
  for (let i = 0; i < n; i++) m.push({ vis: await b.nth(i).isVisible(), box: await b.nth(i).boundingBox(), txt: await b.nth(i).innerText() })
  console.log('MOVIL', JSON.stringify(m))
  const menu = page.getByRole('button', { name: /men/i })
  console.log('MENU', await menu.count(), await menu.first().isVisible().catch(()=>null), JSON.stringify(await menu.first().boundingBox().catch(()=>null)))
  await page.screenshot({ path: S + 'movil-barra.png', clip: { x: 0, y: 0, width: 390, height: 120 } })
})
