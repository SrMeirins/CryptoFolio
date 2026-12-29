import { expect, test, type Page } from './base'
import { esperarPaginaAsentada } from './espera'

// Móvil sin recortes (#750): a 320 y 390 px ningún importe ni rótulo de tarjeta
// termina en elipsis (WCAG 1.4.10). Solo lectura: se bloquea toda petición que
// no sea GET. Sin importes en pantalla (backend casi vacío) la comprobación
// pasa vacía, pero las tarjetas siempre pintan cifras («0,00 €»), así que el
// recorrido sigue vigilando los rótulos y el chip.

const ANCHOS = [320, 390]
const RUTAS = ['/', '/portfolio', '/history']

async function soloLectura(page: Page) {
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
}

/** Textos visibles con elipsis activa (el contenido no cabe y se recorta). */
const recortados = (page: Page) => page.evaluate(() => {
  const salida: { texto: string; clases: string }[] = []
  for (const e of document.querySelectorAll<HTMLElement>('body *')) {
    if (!e.offsetParent) continue
    const s = getComputedStyle(e)
    if (s.textOverflow !== 'ellipsis' || e.scrollWidth <= e.clientWidth) continue
    salida.push({ texto: (e.textContent ?? '').trim(), clases: String(e.className) })
  }
  return salida
})

// Un importe o porcentaje: cifra seguida de moneda o de «%» (no una descripción libre).
const ES_IMPORTE = /\d[\d.,]*\s?(€|\$|%)/

for (const width of ANCHOS) {
  test.describe(`a ${width} px`, () => {
    test.use({ viewport: { width, height: 844 } })

    for (const ruta of RUTAS) {
      test(`${ruta}: ningún importe ni rótulo de tarjeta se recorta`, async ({ page }) => {
        await soloLectura(page)
        await page.goto(ruta)
        await esperarPaginaAsentada(page)
        const cortados = await recortados(page)
        const importes = cortados.filter(c => ES_IMPORTE.test(c.texto))
        const rotulos = cortados.filter(c => /\buppercase\b/.test(c.clases))
        expect(importes, 'importes con elipsis').toEqual([])
        expect(rotulos, 'rótulos en mayúsculas con elipsis').toEqual([])
      })
    }
  })
}

test.describe('Dashboard a 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('el chip de 24 h ocupa una línea', async ({ page }) => {
    await soloLectura(page)
    await page.goto('/')
    await esperarPaginaAsentada(page)
    const chip = page.getByRole('button', { name: /Variación 24 h/ }).first()
    test.skip(await chip.count() === 0, 'sin variación de 24 h en este backend')
    const caja = await chip.boundingBox()
    expect(caja!.height).toBeLessThan(28)
  })
})
