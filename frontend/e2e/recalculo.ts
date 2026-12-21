import { expect, type APIRequestContext } from '@playwright/test'

/**
 * Las escrituras manuales responden sin esperar al FIFO (#713): las pruebas que
 * crean datos por API esperan a que el recálculo termine antes de mirar saldos o
 * cifras, y al limpiar, para no dejarlo en marcha a la prueba siguiente.
 */
export async function esperarRecalculo(request: APIRequestContext, timeout = 60_000): Promise<void> {
  await expect.poll(async () => ((await (await request.get('/api/fifo/estado')).json()) as { estado: string }).estado,
    { timeout, intervals: [250, 500, 1000] }).toBe('ok')
}

/**
 * Borra una operación manual por API. Con un recálculo en marcha el servidor
 * responde 409 (#713), y cada borrado programa uno: se espera y se reintenta.
 */
export async function borrarOperacion(request: APIRequestContext, id: string): Promise<void> {
  await expect.poll(async () => (await request.delete(`/api/transactions/${id}`)).status(),
    { timeout: 60_000, intervals: [100, 250, 500, 1000] }).not.toBe(409)
}
