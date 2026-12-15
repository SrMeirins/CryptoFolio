import { expect, test } from './base'
import type { Page } from '@playwright/test'

// Catalogar en el asistente de la revisión una fila de un tipo desconocido y comprobar que
// se importa con el tipo elegido (#829). CSV sintético con un activo inventado; importa de
// verdad en el backend de pruebas y lo deshace al terminar.

const ACTIVO = 'E2ECATAL'
const NOMBRE = 'e2e-catalogar.csv'
const HEADER_BN = 'User ID,Time,Account,Operation,Coin,Change,Remark'
const HEADER_BV = 'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address'

test.afterEach(async ({ request }) => {
  const importaciones = await (await request.get('/api/imports')).json() as { id: string; filename: string }[]
  for (const i of importaciones.filter(x => x.filename === NOMBRE)) await request.delete(`/api/imports/${i.id}`)
  await request.delete(`/api/settings/assets/${ACTIVO}`)
})

async function subir(page: Page, contenido: string) {
  await page.goto('/import')
  await page.locator('input[type="file"][accept=".csv"]').first().setInputFiles({ name: NOMBRE, mimeType: 'text/csv', buffer: Buffer.from(contenido) })
}

/** Catalogar la operación `etiqueta` como Airdrop en la wallet indicada. */
async function catalogarComoAirdrop(page: Page, etiqueta: string, wallet: string, filas = 1) {
  const fila = page.locator('div', { hasText: etiqueta }).filter({ has: page.getByRole('button', { name: 'Catalogar' }) }).last()
  await fila.getByRole('button', { name: 'Catalogar' }).click()
  await page.getByLabel('Buscar tipo de operación').fill('airdrop')
  await page.getByRole('button', { name: /^Airdrop/ }).click()
  // «Aplicar a todas» arranca marcada y dice cuántas filas tiene el tipo (#829).
  await expect(page.getByLabel(/Aplicar a todas las operaciones del tipo/)).toBeChecked()
  await expect(page.getByText(`(${filas === 1 ? '1 fila' : `${filas} filas`} de este tipo)`)).toBeVisible()
  const combo = page.getByRole('combobox', { name: /^Wallet de recepción/ })
  await combo.click()
  await combo.fill(wallet.slice(0, 7))
  await page.getByRole('option', { name: new RegExp(`^${wallet}`) }).click()
  await page.getByRole('button', { name: 'Catalogar', exact: true }).click()
}

async function operacionesDelActivo(page: Page) {
  const r = await page.request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
  return ((await r.json()) as { transactions: { operation_type: string; amount: string | number }[] }).transactions
}

test('Binance: una fila catalogada en el asistente se importa y aparece en Historial con el tipo elegido', async ({ page }) => {
  const id = Date.now()
  await subir(page, [
    HEADER_BN,
    `1,2019-01-10 09:00:00,Spot,Deposit,EUR,100,${id}`,
    `1,2019-03-10 10:00:00,Spot,Rare Bonus,${ACTIVO},5,${id}`,
  ].join('\n'))

  await expect(page.getByRole('heading', { name: 'Operaciones desconocidas' })).toBeVisible({ timeout: 15_000 })
  await catalogarComoAirdrop(page, 'Rare Bonus', 'Binance Spot')
  await expect(page.getByText('AIRDROP')).toBeVisible()

  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  await expect.poll(async () => (await operacionesDelActivo(page)).map(f => f.operation_type), { timeout: 30_000 }).toEqual(['AIRDROP'])

  await page.goto(`/history?buscar=${ACTIVO}`)
  await expect(page.locator('main').getByText('Airdrop', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
})

test('Binance: con varias filas del tipo, el asistente las cuenta y se importan todas; las no válidas salen en el resumen', async ({ page }) => {
  const id = Date.now()
  await subir(page, [
    HEADER_BN,
    `1,2019-01-10 09:00:00,Spot,Deposit,EUR,100,${id}`,
    `1,2019-03-10 10:00:00,Spot,Rare Bonus,${ACTIVO},5,${id}`,
    `1,2019-03-11 10:00:00,Spot,Rare Bonus,${ACTIVO},7,${id}`,
    `1,2019-03-12 10:00:00,Spot,Rare Bonus,${ACTIVO},0,${id}`,
  ].join('\n'))

  await expect(page.getByText('3 filas de este tipo')).toBeVisible({ timeout: 15_000 })
  await catalogarComoAirdrop(page, 'Rare Bonus', 'Binance Spot', 3)
  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  await expect.poll(async () => (await operacionesDelActivo(page)).map(f => Number(f.amount)).sort(), { timeout: 30_000 }).toEqual([5, 7])
  // La fila con cantidad 0 no se importa y se avisa en el resumen, con el recuento.
  await expect(page.getByText(/«Rare Bonus»: 1 fila\(s\) no se importan porque tienen cantidad 0/)).toBeVisible({ timeout: 60_000 })
})

test('Bitvavo: el tipo desconocido se ofrece al asistente y, catalogado, se importa', async ({ page }) => {
  const id = Date.now()
  await subir(page, [
    HEADER_BV,
    `Europe/Madrid,2019-01-10,10:00:00,deposit,EUR,100,,,,,,,Completed,dep-${id},`,
    `Europe/Madrid,2019-03-10,10:00:00,inventado,${ACTIVO},5,,,,,,,Completed,otro-${id},`,
  ].join('\n'))

  await expect(page.getByRole('heading', { name: 'Operaciones desconocidas' })).toBeVisible({ timeout: 15_000 })
  await catalogarComoAirdrop(page, 'inventado', 'Bitvavo')
  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  await expect.poll(async () => (await operacionesDelActivo(page)).map(f => f.operation_type), { timeout: 30_000 }).toEqual(['AIRDROP'])
})
