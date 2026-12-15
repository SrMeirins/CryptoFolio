import { expect, test } from './base'
import { axeEstable } from './axe'

// Importar un CSV de Bitvavo con una venta y un tipo desconocido (#710). Importa de
// verdad en el backend de pruebas, con un activo inventado, y lo deshace al terminar.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const ACTIVO = 'E2EBITV'
const NOMBRE = 'e2e-bitvavo-ventas.csv'
const HEADER = 'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address'

const csv = () => {
  const id = Date.now()
  return [
    HEADER,
    `Europe/Madrid,2019-01-10,10:00:00,buy,${ACTIVO},50,EUR,2,EUR,-100.25,EUR,0.25,Completed,buy-${id},`,
    `Europe/Madrid,2019-02-10,10:00:00,sell,${ACTIVO},-20,EUR,3,EUR,59.75,EUR,0.25,Completed,sell-${id},`,
    `Europe/Madrid,2019-03-10,10:00:00,inventado,${ACTIVO},5,,,,,,,Completed,otro-${id},`,
  ].join('\n')
}

test.afterEach(async ({ request }) => {
  const importaciones = await (await request.get('/api/imports')).json() as { id: string; filename: string }[]
  for (const i of importaciones.filter(x => x.filename === NOMBRE)) await request.delete(`/api/imports/${i.id}`)
  await request.delete(`/api/settings/assets/${ACTIVO}`)
})

test('la venta se importa y aparece en Historial; el tipo desconocido se ofrece al asistente y se puede ignorar', async ({ page }) => {
  await page.goto('/import')
  await page.locator('input[type="file"][accept=".csv"]').first().setInputFiles({ name: NOMBRE, mimeType: 'text/csv', buffer: Buffer.from(csv()) })

  // El tipo desconocido (#829) ya no se excluye en silencio: se cataloga o se ignora.
  await expect(page.getByRole('heading', { name: 'Operaciones desconocidas' })).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Ignorar' }).click()
  await expect(page.getByText('No reconocemos el formato de este archivo')).toHaveCount(0)
  const r = await (await axeEstable(page)).withTags(WCAG).include('main').analyze()
  expect(r.violations).toEqual([])

  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  // No se espera al final de la importación: la fase de precios consulta toda la base y, según
  // lo que haya en ella y la red, tarda lo que quiera. Basta con que las operaciones estén guardadas.
  await expect.poll(async () => {
    const r = await page.request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
    const filas = ((await r.json()) as { transactions: { operation_type: string }[] }).transactions
    return filas.map(f => f.operation_type).sort()
  }, { timeout: 30_000 }).toEqual(['BUY', 'SELL'])

  await page.goto(`/history?buscar=${ACTIVO}`)
  const main = page.locator('main')
  await expect(main.getByText('Venta', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
  await expect(main.getByText('Compra', { exact: true }).first()).toBeVisible()
  await expect(main.getByText(ACTIVO).first()).toBeVisible()
})

test('un archivo con solo filas excluidas no se presenta como un éxito ni promete importar el resto', async ({ page }) => {
  const id = Date.now()
  // Una venta sin importe cobrado no se puede importar ni catalogar: queda excluida (#710).
  const solo = [HEADER, `Europe/Madrid,2019-03-10,10:00:00,sell,${ACTIVO},-5,EUR,3,,,,,Completed,otro-${id},`].join('\n')
  await page.goto('/import')
  await page.locator('input[type="file"][accept=".csv"]').first().setInputFiles({ name: NOMBRE, mimeType: 'text/csv', buffer: Buffer.from(solo) })
  await expect(page.getByRole('heading', { name: 'No hay nada que importar' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Ya está todo importado')).toHaveCount(0)
  await expect(page.locator('[role="status"] svg.text-positive')).toHaveCount(0)
  const aviso = page.locator('[data-notice="aviso"]', { hasText: 'Una fila no se importa' })
  await expect(aviso).toContainText('Puedes registrarlas a mano con «Nueva operación» en Historial.')
  await expect(aviso).not.toContainText('El resto del archivo')
})
