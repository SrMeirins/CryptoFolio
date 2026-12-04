import { describe, expect, it } from 'vitest'
import { copiaPrevia, recordatorioDias } from './ajustesImportacion'

describe('ajustes de Importar', () => {
  it('por defecto: copia previa y recordatorio a 30 días', () => {
    expect(copiaPrevia(undefined)).toBe(true)
    expect(recordatorioDias({})).toBe(30)
  })
  it('lee lo guardado y descarta lo inválido', () => {
    expect(copiaPrevia({ import_backup_before: 'false' })).toBe(false)
    expect(recordatorioDias({ import_reminder_days: '0' })).toBe(0)
    expect(recordatorioDias({ import_reminder_days: '14' })).toBe(14)
    expect(recordatorioDias({ import_reminder_days: '45' })).toBe(30)
  })
})
