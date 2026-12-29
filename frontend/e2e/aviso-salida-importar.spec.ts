import { expect, test, type Page } from './base'
import { axeEstable } from './axe'
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Salir de Importar a medias (#497): el aviso usa el diálogo común, no
// window.confirm. Nada se importa: la vista previa es sintética y la
// confirmación se intercepta y no responde nunca, así que la importación se
// queda «en curso» sin tocar la base de datos.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const CSV = 'User ID,Time,Account,Operation,Coin,Change,Remark\n1,24-01-01 10:00:00,Spot,Buy,AAA,1,\n'

const PREVIEW = {
  validation: { valid: true, errors: [], warnings: [], info: [], detectedLanguage: 'en', unknownOperations: [], rowCount: 1, dateRange: { from: '2024-01-01', to: '2024-01-01' } },
  transactions: [{ operationType: 'BUY', timestamp: '2024-01-01T10:00:00.000Z', asset: 'AAA', amount: 1, amountNet: 1, costAsset: 'EUR', costAmount: 10, account: 'Spot', subTradeCount: 1, isNew: true, archivo: 0 }],
  duplicateCount: 0, newCount: 1, errors: [], unknownOperationSamples: {}, depositReviews: [], exchange: 'binance',
  archivos: [{ indice: 0, nombre: 'sintetico.csv', exchange: 'binance', reconocido: true, estado: 'listo', motivo: null, nuevas: 1, duplicadas: 0, repetidasEnLote: 0, rango: null }],
}

async function importacionEnCurso(page: Page) {
  // Solo lectura, salvo la vista previa sintética; la confirmación no responde.
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/settings/pending-deposits', r => r.fulfill({ json: [] }))
  await page.route('**/api/imports/preview', r => r.fulfill({ json: PREVIEW }))
  await page.route('**/api/imports/confirm', () => new Promise(() => {}))
  await page.goto('/import')
  await page.locator('input[type="file"][accept=".csv"]').first().setInputFiles({ name: 'sintetico.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) })
  // Un archivo suelto se analiza solo al elegirlo.
  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
}

test('salir a medias abre el diálogo común; «Seguir aquí» se queda y «Salir» navega', async ({ page }) => {
  let nativo = false
  page.on('dialog', d => { nativo = true; void d.dismiss() })
  await importacionEnCurso(page)

  await page.getByRole('navigation').getByRole('link', { name: 'Historial' }).click()
  const dialogo = page.getByRole('dialog', { name: '¿Salir de la importación?' })
  await expect(dialogo).toBeVisible()
  await expect(dialogo.getByRole('button', { name: 'Seguir aquí' })).toBeFocused()
  await dialogo.getByRole('button', { name: 'Seguir aquí' }).click()
  await expect(dialogo).toHaveCount(0)
  await expect(page).toHaveURL(/\/import/)

  await page.getByRole('navigation').getByRole('link', { name: 'Historial' }).click()
  await page.getByRole('dialog', { name: '¿Salir de la importación?' }).getByRole('button', { name: 'Salir sin ver el resultado' }).click()
  await expect(page).toHaveURL(/\/history/)
  expect(nativo).toBe(false)
})

for (const theme of ['dark', 'light'] as const) {
  test(`diálogo de salida sin violaciones de axe (tema ${theme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme })
    await importacionEnCurso(page)
    await page.getByRole('navigation').getByRole('link', { name: 'Historial' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    const r = await (await axeEstable(page)).withTags(WCAG).include('[role="dialog"]').analyze()
    expect(r.violations).toEqual([])
  })
}

// Salir de la revisión con decisiones (#725): avisa, y al volver y subir el mismo archivo
// se conservan; «Empezar de nuevo» pide confirmación. Todo con la vista previa sintética.
const PREVIEW_DESCONOCIDA = {
  ...PREVIEW,
  validation: { ...PREVIEW.validation, unknownOperations: ['Operación sintética'] },
  unknownOperationSamples: { 'Operación sintética': { originalLabel: 'Operación sintética', timestamp: '2024-01-01T10:00:00.000Z', asset: 'AAA', amount: 1 } },
}

async function revisionConDesconocida(page: Page) {
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/settings/pending-deposits', r => r.fulfill({ json: [] }))
  await page.route('**/api/imports/preview', r => r.fulfill({ json: PREVIEW_DESCONOCIDA }))
  await subirSintetico(page)
}

// La firma del archivo incluye su fecha de modificación: se sube un fichero real con fecha fija,
// como el mismo archivo del disco, no un buffer que Playwright fecha en cada subida.
function archivoSintetico(): string {
  const ruta = join(mkdtempSync(join(tmpdir(), 'cf-725-')), 'sintetico.csv')
  writeFileSync(ruta, CSV)
  utimesSync(ruta, new Date('2024-01-02T00:00:00Z'), new Date('2024-01-02T00:00:00Z'))
  return ruta
}

async function subirSintetico(page: Page) {
  await page.goto('/import')
  await page.locator('input[type="file"][accept=".csv"]').first().setInputFiles(archivoSintetico())
  await expect(page.getByRole('heading', { name: 'Operaciones desconocidas' })).toBeVisible()
}

test('en la revisión sin decisiones se sale sin aviso', async ({ page }) => {
  await revisionConDesconocida(page)
  await page.getByRole('navigation').getByRole('link', { name: 'Historial' }).click()
  await expect(page).toHaveURL(/\/history/)
})

test('ignorar, salir con aviso, volver y subir el mismo archivo conserva la decisión', async ({ page }) => {
  await revisionConDesconocida(page)
  await page.getByRole('button', { name: 'Ignorar' }).click()
  await expect(page.getByRole('button', { name: 'Ignorada' })).toBeVisible()

  await page.getByRole('navigation').getByRole('link', { name: 'Historial' }).click()
  const dialogo = page.getByRole('dialog', { name: '¿Salir de la revisión?' })
  await expect(dialogo).toBeVisible()
  await dialogo.getByRole('button', { name: 'Seguir aquí' }).click()
  await expect(page).toHaveURL(/\/import/)

  await page.getByRole('navigation').getByRole('link', { name: 'Historial' }).click()
  await page.getByRole('dialog', { name: '¿Salir de la revisión?' }).getByRole('button', { name: 'Salir de la revisión' }).click()
  await expect(page).toHaveURL(/\/history/)

  await subirSintetico(page)
  await expect(page.getByRole('button', { name: 'Ignorada' })).toBeVisible()
})

test('«Empezar de nuevo» pide confirmación si hay trabajo y descarta al confirmar', async ({ page }) => {
  await revisionConDesconocida(page)
  await page.getByRole('button', { name: 'Ignorar' }).click()

  await page.getByRole('button', { name: 'Empezar de nuevo' }).first().click()
  const dialogo = page.getByRole('dialog', { name: '¿Empezar de nuevo?' })
  await expect(dialogo).toBeVisible()
  await dialogo.getByRole('button', { name: 'Seguir revisando' }).click()
  await expect(page.getByRole('button', { name: 'Ignorada' })).toBeVisible()

  await page.getByRole('button', { name: 'Empezar de nuevo' }).first().click()
  await page.getByRole('dialog', { name: '¿Empezar de nuevo?' }).getByRole('button', { name: 'Descartar y empezar de nuevo' }).click()
  await subirSintetico(page)
  await expect(page.getByRole('button', { name: 'Ignorar' })).toBeVisible()
})

test('con una decisión tomada, «Seguir aquí» en el paso de catalogar conserva el asistente', async ({ page }) => {
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/settings/pending-deposits', r => r.fulfill({ json: [] }))
  await page.route('**/api/imports/preview', r => r.fulfill({ json: {
    ...PREVIEW_DESCONOCIDA,
    validation: { ...PREVIEW_DESCONOCIDA.validation, unknownOperations: ['Operación sintética', 'Otra sintética'] },
    unknownOperationSamples: { ...PREVIEW_DESCONOCIDA.unknownOperationSamples, 'Otra sintética': { originalLabel: 'Otra sintética', timestamp: '2024-01-01T10:00:00.000Z', asset: 'AAA', amount: 1 } },
  } }))
  await subirSintetico(page)
  await page.getByRole('button', { name: 'Ignorar' }).first().click()
  await page.getByRole('button', { name: 'Catalogar' }).last().click()
  await expect(page.getByLabel('Buscar tipo de operación')).toBeVisible()

  await page.getByRole('navigation').getByRole('link', { name: 'Historial' }).click()
  await page.getByRole('dialog', { name: '¿Salir de la revisión?' }).getByRole('button', { name: 'Seguir aquí' }).click()
  await expect(page).toHaveURL(/\/import/)
  await expect(page.getByLabel('Buscar tipo de operación')).toBeVisible()
})

test('el diálogo de reinicio cabe en 390 px y apila los botones', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await revisionConDesconocida(page)
  await page.getByRole('button', { name: 'Ignorar' }).click()
  await page.getByRole('button', { name: 'Empezar de nuevo' }).first().click()
  const dialogo = page.getByRole('dialog', { name: '¿Empezar de nuevo?' })
  const seguir = dialogo.getByRole('button', { name: 'Seguir revisando' })
  const descartar = dialogo.getByRole('button', { name: 'Descartar y empezar de nuevo' })
  for (const b of [seguir, descartar]) {
    const box = (await b.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(390)
  }
  expect((await descartar.boundingBox())!.y).toBeLessThan((await seguir.boundingBox())!.y)
})
