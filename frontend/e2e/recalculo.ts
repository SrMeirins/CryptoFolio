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
