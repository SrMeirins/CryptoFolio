import type { Page } from '@playwright/test'

// Esperas por condición (#744). Las pruebas no duermen un tiempo fijo: esperan
// a un estado observable (un elemento, una respuesta, una red en calma). Estos
// helpers cubren los casos sin elemento al que esperar.

/** Espera a que el navegador pinte `n` fotogramas: lo que un cambio programa para después del render ya ha corrido. */
export async function esperarFotogramas(page: Page, n = 2): Promise<void> {
  await page.evaluate(async veces => {
    for (let i = 0; i < veces; i++) await new Promise<void>(r => requestAnimationFrame(() => r()))
  }, n)
}

/** Carga de la página asentada: red en calma, tipografías listas y un par de fotogramas. */
export async function esperarPaginaAsentada(page: Page): Promise<void> {
  // El WebSocket de precios puede mantener la red activa: tras el límite se sigue.
  await page.waitForLoadState('networkidle').catch(() => { /* el WebSocket puede mantenerla abierta */ })
  await page.evaluate(() => document.fonts.ready)
  await esperarFotogramas(page)
}

/**
 * Petición de datos de la API. Los iconos de activo (/api/assets/X/icon) son
 * imágenes con carga diferida: llegan cuando entran en pantalla, no por el
 * cambio de opción, así que no cuentan.
 */
export const esConsulta = (url: string) => url.includes('/api/') && !/\/api\/assets\/[^/]+\/icon/.test(url)

/**
 * Sigue las peticiones a la API desde antes de cargar la página. `quieta()`
 * espera a que pasen `ms` sin ninguna en vuelo ni nueva y lanza un error si no
 * se calma en `max`: al responder, una consulta lenta dispara otras que dependen
 * de ella. `observar(ms)` exige además `ms` de calma a partir de ahora.
 */
export function vigilarRed(page: Page) {
  const api = (r: { url(): string }) => esConsulta(r.url())
  let enVuelo = 0
  let ultima = Date.now()
  page.on('request', r => { if (api(r)) { enVuelo++; ultima = Date.now() } })
  const acaba = (r: { url(): string }) => { if (api(r)) { enVuelo = Math.max(0, enVuelo - 1); ultima = Date.now() } }
  page.on('requestfinished', acaba)
  page.on('requestfailed', acaba)
  return {
    async quieta(ms = 1500, max = 30_000) {
      const inicio = Date.now()
      // Espera activa sobre un contador de red, no un tiempo fijo: acaba en cuanto
      // hay `ms` de calma. El reloj de la página (page.clock) no lo afecta.
      while (enVuelo > 0 || Date.now() - ultima < ms) {
        if (Date.now() - inicio >= max) throw new Error(`La red no se calmó en ${max} ms (${enVuelo} peticiones en vuelo)`)
        await new Promise(r => setTimeout(r, 250))
      }
    },
    /** Ventana de observación: cuenta `ms` de calma desde ahora, no desde la última petición anterior. */
    async observar(ms: number, max = 30_000) {
      ultima = Date.now()
      await this.quieta(ms, max)
    },
  }
}

/**
 * Espera a que `leer()` no cambie durante `ms` (como mucho `max`, y lanza si no
 * se estabiliza). Para listas que crecen con retraso, como los errores de consola.
 */
export async function esperarEstable<T>(leer: () => T, ms = 1_000, max = 15_000): Promise<void> {
  const inicio = Date.now()
  let valor = JSON.stringify(leer())
  let desde = Date.now()
  while (Date.now() - desde < ms) {
    if (Date.now() - inicio >= max) throw new Error(`El valor no se estabilizó en ${max} ms`)
    await new Promise(r => setTimeout(r, 100))
    const ahora = JSON.stringify(leer())
    if (ahora !== valor) { valor = ahora; desde = Date.now() }
  }
}
