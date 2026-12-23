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
 * espera a que pasen `ms` sin ninguna en vuelo ni nueva (como mucho `max`):
 * al responder, una consulta lenta dispara otras que dependen de ella.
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
      while ((enVuelo > 0 || Date.now() - ultima < ms) && Date.now() - inicio < max) await new Promise(r => setTimeout(r, 250))
    },
  }
}
