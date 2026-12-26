import { expect, test } from './base'
import { esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// Depósito de cripto externo sin coste (#721): lo reconoce una marca propia, no el
// texto de su nota. Se importa por API un depósito de un activo inventado (sin
// precio en ninguna fuente) marcado como «desconocido», se cambia su nota y debe
// seguir en el panel de depósitos pendientes de Importación. Datos sintéticos,
// borrados al terminar.

const ACTIVO = 'E2EDEPEXT'
const NOMBRE = 'e2e-deposito-externo.csv'
const HEADER = 'User ID,Time,Account,Operation,Coin,Change,Remark'

type Req = import('@playwright/test').APIRequestContext

async function limpiar(request: Req) {
  const importaciones = await (await request.get('/api/imports')).json() as { id: string; filename: string }[]
  for (const i of importaciones.filter(x => x.filename === NOMBRE)) await request.delete(`/api/imports/${i.id}`)
  await request.delete(`/api/settings/assets/${ACTIVO}`)
  await esperarRecalculo(request)
}

test.beforeEach(async ({ request }) => limpiar(request))
test.afterEach(async ({ request }) => limpiar(request))

test('al editar la nota de un depósito externo sin coste, sigue pendiente en Importación', async ({ page, request }) => {
  await registrarActivo(request, ACTIVO)
  // Hora distinta en cada ejecución: el hash de la fila no depende de Remark.
  const hora = new Date(Date.now()).toISOString().slice(11, 19)
  const csv = Buffer.from([HEADER, `1,2019-02-10 ${hora},Spot,Deposit,${ACTIVO},7,`].join('\n'))
  const archivo = { name: NOMBRE, mimeType: 'text/csv', buffer: csv }

  // La revisión pide su coste; null = «desconocido», se importa sin precio.
  const vista = await request.post('/api/imports/preview', { multipart: { files: archivo } })
  expect(vista.ok()).toBe(true)
  const revision = ((await vista.json()) as { depositReviews: { txKey: string; asset: string }[] }).depositReviews
  const clave = revision.find(d => d.asset === ACTIVO)!.txKey
  const confirmar = await request.post('/api/imports/confirm', {
    multipart: { files: archivo, depositCosts: JSON.stringify({ [clave]: null }) },
  })
  expect(confirmar.ok()).toBe(true)
  await esperarRecalculo(request)

  const pendientes = async () => ((await (await request.get('/api/settings/pending-deposits')).json()) as { id: string; asset: string }[])
    .filter(d => d.asset === ACTIVO)
  const [deposito] = await pendientes()
  expect(deposito).toBeDefined()

  // El usuario cambia la nota: el depósito no deja de estar pendiente.
  const detalle = (await (await request.get(`/api/transactions?search=${ACTIVO}&limit=5`)).json()) as {
    transactions: { id: string; wallet_id: string; timestamp: string }[]
  }
  const fila = detalle.transactions.find(t => t.id === deposito.id)!
  const editar = await request.put(`/api/transactions/${deposito.id}`, {
    data: { operationType: 'DEPOSIT_CRYPTO', asset: ACTIVO, amount: 7, wallet_id: fila.wallet_id, timestamp: fila.timestamp, notes: 'Desde mi Ledger' },
  })
  expect(editar.ok()).toBe(true)
  await esperarRecalculo(request)
  expect((await pendientes()).map(d => d.id)).toEqual([deposito.id])

  await page.goto('/import')
  await expect(page.getByRole('heading', { name: 'Revisión obligatoria: depósitos sin coste de adquisición' })).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(ACTIVO, { exact: true })).toBeVisible()
})
