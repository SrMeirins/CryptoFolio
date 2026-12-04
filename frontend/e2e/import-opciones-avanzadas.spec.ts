import { expect, test, type Locator, type Page } from './base'
import { axeEstable } from './axe'
import { readFile } from 'node:fs/promises'

// Opciones avanzadas de Importar (#550): copia previa, recordatorio y registro
// descargable. Todo sintético (page.route): la configuración, la importación y los
// avisos se interceptan y cualquier otra escritura se bloquea.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const CSV = 'User ID,Time,Account,Operation,Coin,Change,Remark\n1,24-01-01 10:00:00,Spot,Buy,AAA,1,\n'
const PREVIEW = {
  validation: { valid: true, errors: [], warnings: [], info: [], detectedLanguage: 'en', unknownOperations: [], rowCount: 1, dateRange: { from: '2024-01-01', to: '2024-01-01' } },
  transactions: [{ operationType: 'BUY', timestamp: '2024-01-01T10:00:00.000Z', asset: 'AAA', amount: 1, amountNet: 1, costAsset: 'EUR', costAmount: 10, account: 'Spot', subTradeCount: 1, isNew: true, archivo: 0 }],
  duplicateCount: 0, newCount: 1, errors: [], unknownOperationSamples: {}, depositReviews: [], exchange: 'binance',
  archivos: [{ indice: 0, nombre: 'datos-privados-ana.csv', exchange: 'binance', reconocido: true, estado: 'listo', motivo: null, nuevas: 1, duplicadas: 0, repetidasEnLote: 0, rango: null }],
}
const RESUMEN = {
  importId: '11111111-1111-4111-8111-111111111111', archivo: 'datos-privados-ana.csv', nuevas: 1, duplicadas: 0,
  archivos: [{ importId: '11111111-1111-4111-8111-111111111111', archivo: 'datos-privados-ana.csv', exchange: 'binance', nuevas: 1, duplicadas: 0 }],
  precios: { necesarios: 0, obtenidos: 0, sinPrecio: [] }, avisos: [], impacto: [{ year: 2024, antes: 0, despues: 1234.56 }],
}
const SSE = [
  { phase: 'importing', message: 'Copia de seguridad previa hecha' },
  { phase: 'importing', message: 'Archivo 1 de 1: datos-privados-ana.csv' },
  { phase: 'fifo', message: 'G/P neto: +1234.56€' },
  { phase: 'done', message: 'Proceso completado correctamente', resumen: RESUMEN },
].map(e => `data: ${JSON.stringify(e)}\n\n`).join('')

/** Pulsa la pista visual del interruptor, como lo haría una persona. */
async function pulsar(sw: Locator): Promise<void> {
  const id = await sw.getAttribute('id')
  await sw.page().locator(`label[for="${id}"][aria-hidden="true"]`).click()
}

async function fakeApi(page: Page, config: Record<string, string> = {}) {
  const puts: Array<{ key: string; value: string }> = []
  const estado = { ...config }
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/settings/config', async route => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { key: string; value: string }
      puts.push(body)
      estado[body.key] = body.value
      await route.fulfill({ json: { success: true } })
      return
    }
    try { await route.fulfill({ json: { ...(await (await route.fetch()).json() as Record<string, string>), ...estado } }) } catch { /* navegación en curso */ }
  })
  await page.route('**/api/settings/backup/auto', r => r.fulfill({
    json: { available: true, reason: null, settings: { enabled: true, frequencyHours: 24, keep: 7 }, files: [], lastFailure: null },
  }))
  await page.route('**/api/settings/pending-deposits', r => r.fulfill({ json: [] }))
  return puts
}

test('Más opciones: la copia previa viene activada y se cambia al momento, con Deshacer', async ({ page }) => {
  const puts = await fakeApi(page)
  await page.goto('/import')
  await page.getByRole('button', { name: 'Más opciones' }).click()
  const copia = page.getByRole('switch', { name: 'Copia de seguridad antes de importar' })
  await expect(copia).toBeChecked()
  await expect(page.getByRole('button', { name: 'Recordatorio de reimportar' })).toContainText('Cada 30 días')

  await pulsar(copia)
  await expect(page.getByText('Copia previa desactivada')).toBeVisible()
  expect(puts).toEqual([{ key: 'import_backup_before', value: 'false' }])
  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect.poll(() => puts.at(-1)).toEqual({ key: 'import_backup_before', value: 'true' })
})

test('el recordatorio se elige entre plazos cerrados y se guarda', async ({ page }) => {
  const puts = await fakeApi(page)
  await page.goto('/import')
  await page.getByRole('button', { name: 'Más opciones' }).click()
  await page.getByRole('button', { name: 'Recordatorio de reimportar' }).click()
  await page.getByRole('option', { name: 'Cada 14 días' }).click()
  await expect.poll(() => puts).toEqual([{ key: 'import_reminder_days', value: '14' }])
})

test('los mismos ajustes se ven y editan en Ajustes, Datos', async ({ page }) => {
  const puts = await fakeApi(page, { import_backup_before: 'false', import_reminder_days: '60' })
  await page.goto('/settings?tab=datos')
  const tarjeta = page.getByRole('region', { name: 'Importación' })
  await expect(tarjeta.getByRole('switch', { name: 'Copia de seguridad antes de importar' })).not.toBeChecked()
  await expect(tarjeta.getByRole('button', { name: 'Recordatorio de reimportar' })).toContainText('Cada 60 días')
  await pulsar(tarjeta.getByRole('switch', { name: 'Copia de seguridad antes de importar' }))
  await expect.poll(() => puts).toEqual([{ key: 'import_backup_before', value: 'true' }])
})

test('el recordatorio sale en la campana y se puede silenciar como cualquier aviso', async ({ page }) => {
  await fakeApi(page)
  await page.route('**/api/settings/notifications**', r => r.fulfill({ json: [{
    id: 'import-recordatorio', type: 'info', category: 'Importar',
    message: 'Tu última importación fue el 3 nov 2026: han pasado más de 30 días. Exporta lo nuevo de tus exchanges.',
  }] }))
  await page.goto('/import')
  await page.getByRole('button', { name: /Avisos|Notificaciones/ }).first().click()
  await expect(page.getByText('Tu última importación fue el 3 nov 2026')).toBeVisible()
  await expect(page.getByRole('button', { name: /Descartar/ }).first()).toBeVisible()
})

async function importacionTerminada(page: Page) {
  await fakeApi(page)
  await page.route('**/api/imports/preview', r => r.fulfill({ json: PREVIEW }))
  await page.route('**/api/imports/confirm', r => r.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: SSE }))
  await page.goto('/import')
  await page.locator('input[type="file"][accept=".csv"]').first().setInputFiles({ name: 'datos-privados-ana.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) })
  await page.getByRole('button', { name: 'Confirmar e importar' }).click()
  await page.getByRole('button', { name: 'Ver detalles técnicos' }).click()
}

test('el registro descargable cuenta lo ocurrido sin nombres de archivo ni importes', async ({ page }) => {
  await importacionTerminada(page)
  const descarga = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Descargar registro' }).click()
  const fichero = await descarga
  expect(fichero.suggestedFilename()).toMatch(/^registro-importacion-\d{4}-\d{2}-\d{2}\.txt$/)
  const texto = await readFile(await fichero.path(), 'utf-8')
  expect(texto).toContain('Copia de seguridad previa hecha')
  expect(texto).toContain('Archivo 1 (binance): 1 nuevas, 0 duplicadas')
  expect(texto).not.toContain('ana')
  expect(texto).not.toContain('1234')
})

for (const theme of ['dark', 'light'] as const) {
  for (const vista of [{ nombre: 'escritorio', width: 1280, height: 800 }, { nombre: 'móvil', width: 390, height: 844 }]) {
    test(`Más opciones sin violaciones de axe, texto de 14 px o más y sin desborde (${theme}, ${vista.nombre})`, async ({ page }) => {
      await page.setViewportSize({ width: vista.width, height: vista.height })
      await page.emulateMedia({ colorScheme: theme })
      await fakeApi(page)
      await page.goto('/import')
      await page.getByRole('button', { name: 'Más opciones' }).click()
      const seccion = page.locator('main').locator('div', { has: page.getByRole('switch', { name: 'Copia de seguridad antes de importar' }) }).last()
      await expect(seccion).toBeVisible()
      const r = await (await axeEstable(page)).withTags(WCAG).analyze()
      expect(r.violations).toEqual([])
      const pequenos = await page.locator('main').evaluate(main => [...main.querySelectorAll('p, label, span')]
        .filter(el => el.childElementCount === 0 && el.textContent?.trim() && parseFloat(getComputedStyle(el).fontSize) < 14 && el.closest('[aria-hidden="true"]') === null
          && /copia|recordatorio|registro|campana|importa/i.test(el.textContent ?? ''))
        .map(el => `${el.textContent?.trim().slice(0, 40)}: ${getComputedStyle(el).fontSize}`))
      expect(pequenos).toEqual([])
      const desborde = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
      expect(desborde).toBe(false)
    })
  }
}
