import { expect, type APIRequestContext } from '@playwright/test'

/**
 * Da de alta un activo de prueba en el catálogo (#720): el alta manual rechaza
 * los símbolos que la app no conoce. Es idempotente; la limpieza de cada spec
 * lo borra con DELETE /api/settings/assets/<símbolo>.
 */
export async function registrarActivo(request: APIRequestContext, symbol: string): Promise<void> {
  const r = await request.post('/api/settings/assets', { data: { symbol, name: symbol } })
  expect(r.ok(), await r.text()).toBe(true)
}
