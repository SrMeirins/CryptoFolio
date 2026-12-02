import { describe, expect, it } from 'vitest'
import type { ImportRecord } from '../../api/portfolio'
import { etiquetaDeshacer, mensajeDeshacer, resumenImportacion } from './historialVista'

const base: ImportRecord = {
  id: '11111111-1111-4111-8111-111111111111', filename: 'sintetico.csv', imported_at: '2026-10-01T10:00:00Z', exchange: 'binance',
  row_count: 12, skipped_count: 0, transaction_count: '10', date_from: null, date_to: null,
  buy_count: '6', sell_count: '4', withdraw_count: '0', deposit_count: '0',
}

describe('historialVista (#549)', () => {
  it('cuenta nuevas y repetidas sin avisos si todo entró', () => {
    expect(resumenImportacion(base)).toEqual({ nuevas: 10, repetidas: 0, avisos: [] })
  })
  it('avisa de las filas omitidas', () => {
    const r = resumenImportacion({ ...base, skipped_count: 3 })
    expect(r.repetidas).toBe(3)
    expect(r.avisos[0]).toContain('3 filas omitidas')
  })
  it('avisa si no quedan operaciones vigentes', () => {
    expect(resumenImportacion({ ...base, transaction_count: '0' }).avisos).toHaveLength(1)
  })
  it('una importación de retiradas no avisa de filas omitidas', () => {
    expect(resumenImportacion({ ...base, tipo: 'retiradas', skipped_count: 2, transaction_count: '0' }).avisos).toEqual([])
  })
  it('el diálogo de deshacer lleva los recuentos', () => {
    expect(mensajeDeshacer(base)).toContain('10 operaciones')
    expect(etiquetaDeshacer({ ...base, transaction_count: '1' })).toBe('Deshacer y borrar 1 operación')
    expect(etiquetaDeshacer({ ...base, tipo: 'retiradas' })).toBe('Quitar registro')
  })
})
