import { describe, expect, it } from 'vitest'
import type { ImportRecord } from '../../api/portfolio'
import {
  avisoDeshecho, desgloseImportacion, etiquetaDeshacer, mensajeDeshacer, nombreExchange, periodoDatos,
  resumenHistorial, resumenImportacion, textoRepetidas,
} from './historialVista'

const base: ImportRecord = {
  id: '11111111-1111-4111-8111-111111111111', filename: 'sintetico.csv', imported_at: '2026-10-01T10:00:00Z', exchange: 'binance',
  row_count: 12, skipped_count: 0, transaction_count: '10', date_from: null, date_to: null,
  buy_count: '6', sell_count: '4', withdraw_count: '0', deposit_count: '0',
}

describe('historialVista (#549)', () => {
  it('cuenta nuevas y repetidas sin avisos si todo entró', () => {
    expect(resumenImportacion(base)).toEqual({ nuevas: 10, repetidas: 0, avisos: [] })
  })
  it('las repetidas no son un aviso: se explican en el detalle', () => {
    const r = resumenImportacion({ ...base, skipped_count: 3 })
    expect(r.repetidas).toBe(3)
    expect(r.avisos).toEqual([])
    expect(textoRepetidas({ ...base, skipped_count: 3 })).toContain('3 filas no crearon operación')
    expect(textoRepetidas({ ...base, skipped_count: 1 })).toContain('1 fila no creó operación')
    expect(textoRepetidas(base)).toBeNull()
  })
  it('avisa si el archivo no aportó operaciones o ya no le quedan', () => {
    expect(resumenImportacion({ ...base, transaction_count: '0', skipped_count: 5 }).avisos[0]).toContain('No aportó operaciones')
    expect(resumenImportacion({ ...base, transaction_count: '0' }).avisos[0]).toContain('Ya no queda ninguna operación')
  })
  it('periodo y desglose con fechas legibles y conjunción final', () => {
    const imp = { ...base, date_from: '2025-01-05T12:00:00Z', date_to: '2025-06-30T12:00:00Z', deposit_count: '1' }
    expect(periodoDatos(imp)).toBe('del 5 ene 2025 al 30 jun 2025')
    expect(periodoDatos(base)).toBeNull()
    expect(desgloseImportacion(imp)).toBe('6 compras, 4 ventas y 1 depósito')
    expect(desgloseImportacion({ ...base, sell_count: '0' })).toBe('6 compras')
    expect(desgloseImportacion({ ...base, buy_count: '0', sell_count: '0' })).toBeNull()
  })
  it('resumen del historial sin contar las retiradas y con miles', () => {
    expect(resumenHistorial([{ ...base, transaction_count: '1200' }, { ...base, tipo: 'retiradas', transaction_count: '0' }]))
      .toBe('2 archivos importados, 1.200 operaciones en tu historial')
  })
  it('exchange sin nombre conocido o ausente', () => {
    expect(nombreExchange('bitvavo')).toBe('Bitvavo')
    expect(nombreExchange(null)).toBeNull()
  })
  it('el aviso tras deshacer dice qué se borró', () => {
    expect(avisoDeshecho(base)).toEqual({ titulo: 'Importación deshecha', texto: 'Se borraron 10 operaciones de «sintetico.csv».' })
    expect(avisoDeshecho({ ...base, tipo: 'retiradas' }).titulo).toBe('Registro quitado')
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
