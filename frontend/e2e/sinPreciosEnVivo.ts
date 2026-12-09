import type { Page } from './base'

// Los specs que sirven precios falsos con `page.route('**/api/prices/live')`
// deben cortar también el WebSocket de precios (#683): si la base tiene un
// activo real con el mismo símbolo, el backend emite su precio real por
// `/ws/prices`, `mergePrices` pisa el sintético y el resultado depende de los
// datos. Sin `connectToServer()`, Playwright simula el servidor: la conexión
// se abre, pero nunca emite precios.
export async function sinPreciosEnVivo(page: Page) {
  await page.routeWebSocket('**/ws/prices', () => { /* sin precios */ })
}
