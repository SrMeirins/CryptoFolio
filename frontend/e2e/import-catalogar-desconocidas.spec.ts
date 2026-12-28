import { expect, test } from './base'
import type { Page } from '@playwright/test'

// Catalogar en el asistente de la revisión una fila de un tipo desconocido y comprobar que
// se importa con el tipo elegido (#829). CSV sintético con activos inventados; importa de
// verdad en el backend de pruebas y lo deshace al terminar.
//
// Ninguna prueba depende de una consulta de precio: con un activo inventado espera su turno
// en la cola de CoinGecko (segundos o minutos en el CI) antes de guardar nada. Por eso el
// precio se escribe a mano (Airdrop) o el tipo no lo lleva (Fork). Cada prueba usa su propio
// activo y sus propias filas: el hash de una fila de Binance no mira la columna Remark, así
// que dos pruebas con la misma fila se verían como «ya importada».

const NOMBRE = 'e2e-catalogar.csv'
const ACTIVOS = { binance: 'E2ECATAL', varias: 'E2ECATVA', bitvavo: 'E2ECATBV', reimporta: 'E2ECATRE', todo: 'E2ECATTO' }
const HEADER_BN = 'User ID,Time,Account,Operation,Coin,Change,Remark'
const HEADER_BV = 'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address'

test.afterEach(async ({ request }) => {
  const importaciones = await (await request.get('/api/imports')).json() as { id: string; filename: string }[]
  for (const i of importaciones.filter(x => x.filename === NOMBRE)) await request.delete(`/api/imports/${i.id}`)
  for (const activo of Object.values(ACTIVOS)) await request.delete(`/api/settings/assets/${activo}`)
})

/** Hora del día distinta en cada ejecución, para que las filas EUR no coincidan con restos anteriores. */
const hora = () => new Date(Date.now()).toISOString().slice(11, 19)

async function subir(page: Page, contenido: string) {
  await page.goto('/import')
  await page.locator('input[type="file"][accept=".csv"]').first().setInputFiles({ name: NOMBRE, mimeType: 'text/csv', buffer: Buffer.from(contenido) })
}

interface Catalogacion {
  etiqueta: string
  tipo: 'Airdrop' | 'Fork'
  wallet: string
  filas?: number
}

/** Cataloga la operación `etiqueta` en la wallet indicada; al Airdrop le escribe el precio. */
async function catalogar(page: Page, { etiqueta, tipo, wallet, filas = 1 }: Catalogacion) {
  const fila = page.locator('div', { hasText: etiqueta }).filter({ has: page.getByRole('button', { name: 'Catalogar' }) }).last()
  await fila.getByRole('button', { name: 'Catalogar' }).click()
  await page.getByLabel('Buscar tipo de operación').fill(tipo.toLowerCase())
  await page.getByRole('button', { name: new RegExp(`^${tipo}`) }).click()
  // «Aplicar a todas» arranca marcada y dice cuántas filas tiene el tipo (#829).
  await expect(page.getByLabel(/Aplicar a todas las operaciones del tipo/)).toBeChecked()
  await expect(page.getByText(`(${filas === 1 ? '1 fila' : `${filas} filas`} de este tipo)`)).toBeVisible()
  if (tipo === 'Airdrop') await page.getByRole('spinbutton', { name: 'Precio por unidad en EUR' }).fill('2')
  const combo = page.getByRole('combobox', { name: /^Wallet/ })
  await combo.click()
  await combo.fill(wallet.slice(0, 7))
  await page.getByRole('option', { name: new RegExp(`^${wallet}`) }).click()
  await page.getByRole('button', { name: 'Catalogar', exact: true }).click()
}

/** Las operaciones guardadas del activo: se guardan antes de la fase de precios de la importación. */
async function operaciones(page: Page, activo: string) {
  const r = await page.request.get(`/api/transactions?search=${activo}&limit=50`)
  return ((await r.json()) as { transactions: { operation_type: string; amount: string | number }[] }).transactions
}

test('Binance: una fila catalogada en el asistente se importa y aparece en Historial con el tipo elegido', async ({ page }) => {
  const activo = ACTIVOS.binance
  await subir(page, [
    HEADER_BN,
    `1,2019-01-10 ${hora()},Spot,Deposit,EUR,100,`,
    `1,2019-03-10 ${hora()},Spot,Rare Bonus,${activo},5,`,
  ].join('\n'))

  await expect(page.getByRole('heading', { name: 'Operaciones desconocidas' })).toBeVisible({ timeout: 15_000 })
  await catalogar(page, { etiqueta: 'Rare Bonus', tipo: 'Airdrop', wallet: 'Binance Spot' })
  await expect(page.getByText('AIRDROP')).toBeVisible()

  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  await expect.poll(async () => (await operaciones(page, activo)).map(f => f.operation_type), { timeout: 30_000 }).toEqual(['AIRDROP'])

  await page.goto(`/history?buscar=${activo}`)
  await expect(page.locator('main').getByText('Airdrop', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
})

test('Binance: con varias filas del tipo, el asistente las cuenta y se importan todas las que se puede', async ({ page }) => {
  const activo = ACTIVOS.varias
  await subir(page, [
    HEADER_BN,
    `1,2019-01-11 ${hora()},Spot,Deposit,EUR,100,`,
    `1,2019-04-10 ${hora()},Spot,Rare Split,${activo},5,`,
    `1,2019-04-11 ${hora()},Spot,Rare Split,${activo},7,`,
    `1,2019-04-12 ${hora()},Spot,Rare Split,${activo},0,`,
  ].join('\n'))

  await expect(page.getByText('3 filas de este tipo')).toBeVisible({ timeout: 15_000 })
  await catalogar(page, { etiqueta: 'Rare Split', tipo: 'Fork', wallet: 'Binance Spot', filas: 3 })
  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  // La fila con cantidad 0 no se importa; su aviso se comprueba en la prueba del resumen.
  await expect.poll(async () => (await operaciones(page, activo)).map(f => Number(f.amount)).sort(), { timeout: 30_000 }).toEqual([5, 7])
})

test('las filas catalogadas que no se importan salen en el resumen, con su recuento', async ({ page }) => {
  // La confirmación se sirve desde la prueba: el resumen real llega tras la fase de precios, que tarda
  // lo que tarden las fuentes. Que el backend lo envíe se prueba en sus tests.
  const resumen = {
    importId: '00000000-0000-4000-8000-000000000829', archivo: NOMBRE, nuevas: 3, duplicadas: 0,
    precios: { necesarios: 0, obtenidos: 0, sinPrecio: [] }, avisos: [], impacto: [],
    catalogadasSinImportar: [{
      etiqueta: 'Rare Split', motivo: 'cantidad_cero', filas: 1,
      mensaje: '«Rare Split»: 1 fila(s) no se importan porque tienen cantidad 0.',
      ejemplos: [{ fecha: '2019-04-12', activo: ACTIVOS.varias, importe: 0 }],
    }],
  }
  await page.route('**/api/imports/confirm', route => route.fulfill({
    contentType: 'text/event-stream',
    body: `data: ${JSON.stringify({ phase: 'done', message: 'Proceso completado correctamente', resumen })}\n\n`,
  }))
  await subir(page, [HEADER_BN, `1,2019-01-12 ${hora()},Spot,Deposit,EUR,100,`].join('\n'))
  await page.getByRole('button', { name: 'Confirmar e importar' }).click()

  await expect(page.getByText(/«Rare Split»: 1 fila\(s\) no se importan porque tienen cantidad 0/)).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('link', { name: 'Ir a Historial' })).toBeVisible()
})

test('Bitvavo: el tipo desconocido se ofrece al asistente y, catalogado, se importa', async ({ page }) => {
  const activo = ACTIVOS.bitvavo
  const id = Date.now()
  await subir(page, [
    HEADER_BV,
    `Europe/Madrid,2019-01-10,${hora()},deposit,EUR,100,,,,,,,Completed,dep-${id},`,
    `Europe/Madrid,2019-03-10,${hora()},inventado,${activo},5,,,,,,,Completed,otro-${id},`,
  ].join('\n'))

  await expect(page.getByRole('heading', { name: 'Operaciones desconocidas' })).toBeVisible({ timeout: 15_000 })
  await catalogar(page, { etiqueta: 'inventado', tipo: 'Airdrop', wallet: 'Bitvavo' })
  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  await expect.poll(async () => (await operaciones(page, activo)).map(f => f.operation_type), { timeout: 30_000 }).toEqual(['AIRDROP'])
})

test('reimportar con todo lo conocido ya importado sigue ofreciendo catalogar el tipo desconocido pendiente (#837)', async ({ page }) => {
  const activo = ACTIVOS.reimporta
  const csv = [
    HEADER_BN,
    `1,2019-01-13 ${hora()},Spot,Deposit,EUR,100,`,
    `1,2019-05-10 ${hora()},Spot,Rare Fork,${activo},5,`,
    `1,2019-05-11 ${hora()},Spot,Rare Gift,${activo},7,`,
  ].join('\n')
  await subir(page, csv)
  await expect(page.getByRole('heading', { name: 'Operaciones desconocidas' })).toBeVisible({ timeout: 15_000 })
  await catalogar(page, { etiqueta: 'Rare Fork', tipo: 'Fork', wallet: 'Binance Spot' })
  // El otro tipo se ignora: no se importa y queda pendiente.
  await page.locator('div', { hasText: 'Rare Gift' }).filter({ has: page.getByRole('button', { name: 'Ignorar' }) }).last().getByRole('button', { name: 'Ignorar' }).click()
  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  await expect.poll(async () => (await operaciones(page, activo)).map(f => f.operation_type), { timeout: 30_000 }).toEqual(['FORK'])

  // Segunda vez: todo lo conocido está importado, pero queda un tipo desconocido sin importar.
  await subir(page, csv)
  await expect(page.getByRole('heading', { name: 'Operaciones desconocidas' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Rare Gift').first()).toBeVisible()
  await expect(page.getByText('Rare Fork')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Ya está todo importado' })).toHaveCount(0)
})

test('reimportar sin nada pendiente mantiene «Ya está todo importado» (#837)', async ({ page }) => {
  const activo = ACTIVOS.todo
  const csv = [
    HEADER_BN,
    `1,2019-01-14 ${hora()},Spot,Deposit,EUR,100,`,
    `1,2019-06-10 ${hora()},Spot,Rare Fork,${activo},5,`,
  ].join('\n')
  await subir(page, csv)
  await expect(page.getByRole('heading', { name: 'Operaciones desconocidas' })).toBeVisible({ timeout: 15_000 })
  await catalogar(page, { etiqueta: 'Rare Fork', tipo: 'Fork', wallet: 'Binance Spot' })
  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  await expect.poll(async () => (await operaciones(page, activo)).map(f => f.operation_type), { timeout: 30_000 }).toEqual(['FORK'])

  await subir(page, csv)
  await expect(page.getByRole('heading', { name: 'Ya está todo importado' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('heading', { name: 'Operaciones desconocidas' })).toHaveCount(0)
})
