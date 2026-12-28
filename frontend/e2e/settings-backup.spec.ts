import { expect, test, type Page } from '@playwright/test'
import { axeEstable } from './axe'

// Copias de seguridad en Datos (#453). Solo lectura: exportar, revisar,
// restaurar, la lista de estados previos y volver atrás se interceptan con
// respuestas sintéticas; nada llega a la base de datos.

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const SNAPSHOT_ID = '00000000-0000-4000-8000-0000000000aa'

const SEALED = {
  format: 'cryptofolio-backup', schema: 20, exported_at: '2026-01-02T03:04:05.000Z', encrypted: true,
  kdf: { name: 'argon2id', salt: 'c2FsdHNhbHRzYWx0c2FsdA==', memory: 65536, iterations: 3, parallelism: 1 },
  cipher: { name: 'aes-256-gcm', iv: 'aXZpdml2aXZpdml2', tag: 'dGFndGFndGFndGFndGFnZw==' },
  payload: 'cGF5bG9hZA==',
}
const PREVIEW = {
  schema: 20, exported_at: SEALED.exported_at, encrypted: true,
  counts: { transactions: 12, wallets: 3, app_config: 2, raw_transactions: 0 },
  current: { transactions: 15, wallets: 3, app_config: 2, raw_transactions: 0 },
}

interface Calls { exports: unknown[]; previews: unknown[]; restores: unknown[]; reverts: string[] }

async function fakeBackupApi(page: Page, { snapshots = [] as unknown[] } = {}): Promise<Calls> {
  const calls: Calls = { exports: [], previews: [], restores: [], reverts: [] }
  await page.route('**/api/settings/backup', async route => {
    calls.exports.push(route.request().postDataJSON())
    await route.fulfill({ json: SEALED })
  })
  await page.route('**/api/settings/backup/preview', async route => {
    const body = route.request().postDataJSON() as { password?: string }
    calls.previews.push(body)
    if (body.password !== 'contrasena-buena') {
      await route.fulfill({ status: 400, json: { error: 'Contraseña incorrecta o copia dañada', code: 'contrasena' } })
      return
    }
    await route.fulfill({ json: PREVIEW })
  })
  await page.route('**/api/settings/backup/restore', async route => {
    calls.restores.push(route.request().postDataJSON())
    await route.fulfill({ json: { restored: PREVIEW.counts, snapshotId: SNAPSHOT_ID } })
  })
  await page.route('**/api/fifo/estado', route => route.fulfill({ json: { estado: 'ok' } }))
  await page.route('**/api/settings/backup/snapshots', route => route.fulfill({ json: snapshots }))
  await page.route('**/api/settings/backup/snapshots/*/revert', async route => {
    calls.reverts.push(route.request().url().split('/').at(-2) ?? '')
    await route.fulfill({ json: { reverted: true } })
  })
  return calls
}

function card(page: Page) {
  return page.getByRole('region', { name: 'Copias de seguridad' })
}

test('exportar cifrada: valida la contraseña y la envía en el cuerpo', async ({ page }) => {
  const calls = await fakeBackupApi(page)
  await page.goto('/settings?tab=datos')
  const c = card(page)
  await expect(c.getByRole('switch', { name: 'Cifrar con contraseña' })).toBeChecked()
  const submit = c.getByRole('button', { name: 'Descargar copia cifrada' })

  await c.getByLabel('Contraseña', { exact: true }).fill('corta')
  await submit.click()
  await expect(c.getByRole('alert')).toHaveText('Al menos 8 caracteres.')
  await c.getByLabel('Contraseña', { exact: true }).fill('contrasena-larga')
  await c.getByLabel('Repite la contraseña').fill('otra-distinta')
  await expect(c.getByRole('alert')).toHaveText('Las contraseñas no coinciden.')
  expect(calls.exports).toHaveLength(0)

  await c.getByLabel('Repite la contraseña').fill('contrasena-larga')
  const download = page.waitForEvent('download')
  await submit.click()
  expect((await download).suggestedFilename()).toMatch(/^cryptofolio-backup-\d{4}-\d{2}-\d{2}\.json$/)
  expect(calls.exports).toEqual([{ password: 'contrasena-larga' }])
  expect(page.url()).not.toContain('contrasena')
})

test('exportar sin cifrar: aviso claro y sin contraseña', async ({ page }) => {
  const calls = await fakeBackupApi(page)
  await page.goto('/settings?tab=datos')
  const c = card(page)
  await c.getByText('Cifrar con contraseña').click()
  await expect(c.getByRole('switch', { name: 'Cifrar con contraseña' })).not.toBeChecked()
  await expect(c.getByRole('note')).toContainText('texto legible')
  const download = page.waitForEvent('download')
  await c.getByRole('button', { name: 'Descargar copia', exact: true }).click()
  await download
  expect(calls.exports).toEqual([{}])
})

test('restaurar: contraseña, vista previa, confirmación y deshacer', async ({ page }) => {
  const calls = await fakeBackupApi(page)
  await page.goto('/settings?tab=datos')
  const c = card(page)
  await c.getByLabel('Elegir copia').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(SEALED)) })
  const form = c.getByRole('form', { name: 'Copia elegida' })
  await expect(form).toContainText('copia.json')
  await expect(form).toContainText('cifrada')

  await form.getByLabel('Contraseña de la copia').fill('contrasena-mala')
  await form.getByRole('button', { name: 'Revisar contenido' }).click()
  await expect(form.getByRole('alert')).toHaveText('Contraseña incorrecta o copia dañada')

  await form.getByLabel('Contraseña de la copia').fill('contrasena-buena')
  await form.getByRole('button', { name: 'Revisar contenido' }).click()
  const tabla = form.getByRole('table', { name: 'Contenido de la copia frente a los datos actuales' })
  await expect(tabla.locator('[data-tabla="transactions"]')).toContainText('12')
  await expect(tabla.locator('[data-tabla="transactions"]')).toContainText('(-3)')
  await expect(tabla.locator('[data-tabla="raw_transactions"]')).toHaveCount(0)
  expect(calls.restores).toHaveLength(0)

  await form.getByRole('button', { name: 'Restaurar esta copia' }).click()
  const dialog = page.getByRole('dialog', { name: 'Restaurar la copia' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Restaurar' }).click()
  await expect.poll(() => calls.restores.length).toBe(1)
  expect(calls.restores[0]).toMatchObject({ password: 'contrasena-buena', confirm: true })

  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect.poll(() => calls.reverts).toEqual([SNAPSHOT_ID])
})

test('un fichero ajeno o del formato anterior se rechaza sin enviarlo', async ({ page }) => {
  const calls = await fakeBackupApi(page)
  await page.goto('/settings?tab=datos')
  const c = card(page)
  await c.getByLabel('Elegir copia').setInputFiles({ name: 'otro.json', mimeType: 'application/json', buffer: Buffer.from('{"hola":1}') })
  await expect(c.getByRole('alert')).toHaveText('El fichero no es una copia de CryptoFolio.')
  await c.getByLabel('Elegir copia').setInputFiles({ name: 'vieja.json', mimeType: 'application/json', buffer: Buffer.from('{"version":"1.0"}') })
  await expect(c.getByRole('alert')).toContainText('formato anterior')
  expect(calls.previews).toHaveLength(0)
})

test('con un estado previo guardado, se puede volver a él tras confirmar', async ({ page }) => {
  const calls = await fakeBackupApi(page, { snapshots: [{ id: SNAPSHOT_ID, created_at: '2026-01-03T10:00:00.000Z', schema: 20, counts: { transactions: 7 } }] })
  await page.goto('/settings?tab=datos')
  const c = card(page)
  await expect(c).toContainText('Estado anterior')
  await expect(c).toContainText('7 operaciones')
  await c.getByRole('button', { name: 'Volver al estado anterior' }).click()
  await page.getByRole('dialog', { name: 'Volver al estado anterior' }).getByRole('button', { name: 'Volver' }).click()
  await expect.poll(() => calls.reverts).toEqual([SNAPSHOT_ID])
})

test('las copias previas se listan con fecha, origen y recuento y se eliminan una a una o todas, tras confirmar (#864)', async ({ page }) => {
  const OTRA_ID = '00000000-0000-4000-8000-0000000000bb'
  const TERCERA_ID = '00000000-0000-4000-8000-0000000000cc'
  let vivas = [
    { id: SNAPSHOT_ID, created_at: '2026-01-03T10:00:00.000Z', schema: 42, counts: { transactions: 7 }, origen: 'borrado' },
    { id: OTRA_ID, created_at: '2026-01-02T10:00:00.000Z', schema: 42, counts: { transactions: 1 }, origen: 'restauracion' },
    { id: TERCERA_ID, created_at: '2026-01-01T10:00:00.000Z', schema: 40, counts: { transactions: 0 }, origen: null },
  ]
  const borradas: string[] = []
  await fakeBackupApi(page)
  await page.route('**/api/settings/backup/snapshots', async route => {
    if (route.request().method() === 'DELETE') { borradas.push('todas'); vivas = []; await route.fulfill({ json: { deleted: 3 } }); return }
    await route.fulfill({ json: vivas })
  })
  await page.route('**/api/settings/backup/snapshots/*', async route => {
    if (route.request().method() !== 'DELETE') { await route.fallback(); return }
    const id = route.request().url().split('/').at(-1) ?? ''
    borradas.push(id)
    vivas = vivas.filter(v => v.id !== id)
    await route.fulfill({ json: { deleted: true } })
  })
  await page.goto('/settings?tab=datos')
  const c = card(page)
  const otras = c.getByRole('list', { name: 'Copias previas anteriores' })
  await expect(c).toContainText('antes de borrar todos los datos, con 7 operaciones')
  await expect(otras).toContainText('Guardada antes de restaurar una copia, con 1 operación')
  await expect(otras).toContainText('Guardada sin origen registrado, con 0 operaciones')

  // La más reciente es la del «Deshacer»: su confirmación avisa y cancelar no borra nada.
  await c.getByRole('button', { name: /^Eliminar la copia previa del .*antes de borrar todos los datos$/ }).click()
  await expect(page.getByRole('dialog', { name: 'Eliminar la copia previa' })).toContainText('ya no podrás deshacerlo')
  await page.getByRole('dialog', { name: 'Eliminar la copia previa' }).getByRole('button', { name: 'Cancelar' }).click()

  // Una que no es la más reciente no lleva el aviso; cancelar no borra nada.
  await otras.getByRole('button', { name: /^Eliminar la copia previa del/ }).first().click()
  await expect(page.getByRole('dialog', { name: 'Eliminar la copia previa' })).not.toContainText('ya no podrás deshacerlo')
  await page.getByRole('dialog', { name: 'Eliminar la copia previa' }).getByRole('button', { name: 'Cancelar' }).click()
  expect(borradas).toEqual([])

  // Una a una.
  await otras.getByRole('button', { name: /^Eliminar la copia previa del/ }).first().click()
  await page.getByRole('dialog', { name: 'Eliminar la copia previa' }).getByRole('button', { name: 'Eliminar la copia' }).click()
  await expect.poll(() => borradas).toEqual([OTRA_ID])
  await expect(otras.getByRole('listitem')).toHaveCount(1)

  // Todas.
  await vivasRestablecer()
  async function vivasRestablecer() {
    vivas = [
      { id: SNAPSHOT_ID, created_at: '2026-01-03T10:00:00.000Z', schema: 42, counts: { transactions: 7 }, origen: 'borrado' },
      { id: TERCERA_ID, created_at: '2026-01-01T10:00:00.000Z', schema: 40, counts: { transactions: 0 }, origen: null },
    ]
    await page.reload()
  }
  await c.getByRole('button', { name: 'Eliminar todas las copias previas' }).click()
  await expect(page.getByRole('dialog', { name: 'Eliminar las copias previas' })).toContainText('ya no podrás deshacerlo')
  await page.getByRole('dialog', { name: 'Eliminar las copias previas' }).getByRole('button', { name: /^Eliminar \d+ copias previas$/ }).click()
  await expect.poll(() => borradas).toEqual([OTRA_ID, 'todas'])
  await expect(c).not.toContainText('Estado anterior')
})

for (const theme of ['dark', 'light'] as const) {
  test(`Copias de seguridad sin violaciones de axe (tema ${theme})`, async ({ page }) => {
    await fakeBackupApi(page, { snapshots: [{ id: SNAPSHOT_ID, created_at: '2026-01-03T10:00:00.000Z', schema: 20, counts: { transactions: 7 } }] })
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await page.goto('/settings?tab=datos')
    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme)
    await card(page).getByLabel('Elegir copia').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(SEALED)) })
    await expect(card(page).getByRole('form', { name: 'Copia elegida' })).toContainText('copia.json')
    const { violations } = await (await axeEstable(page)).include('section[aria-label="Copias de seguridad"]').withTags(WCAG).analyze()
    expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).slice(0, 3).join(' | ')}`)).toEqual([])
  })
}

test('borrar todos los datos: el texto dice el alcance y Deshacer vuelve al estado guardado (#723)', async ({ page }) => {
  const calls = await fakeBackupApi(page)
  const borrados: unknown[] = []
  await page.route('**/api/settings/data/transactions', async route => {
    borrados.push(route.request().postDataJSON())
    await route.fulfill({ json: { success: true, snapshotId: SNAPSHOT_ID } })
  })
  await page.goto('/settings?tab=datos')
  const zona = page.getByRole('region', { name: 'Zona de peligro' })
  await expect(zona).toContainText('puedes volver atrás')
  await zona.getByRole('button', { name: 'Borrar todos los datos' }).click()
  await expect(zona).toContainText('Se conservan los ajustes, las alertas, las claves de servicio')
  await expect(zona).toContainText('Volver al estado anterior')
  await zona.getByPlaceholder('CONFIRMAR').fill('CONFIRMAR')
  await zona.getByRole('button', { name: 'Borrar todos los datos' }).click()
  await expect.poll(() => borrados).toEqual([{ confirm: true }])

  await page.getByRole('button', { name: 'Deshacer' }).click()
  await expect.poll(() => calls.reverts).toEqual([SNAPSHOT_ID])
})
