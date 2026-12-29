import { describe, expect, it } from 'vitest'
import { avisoReimportar, fechasParaCopiar, marcasAnio, mesesSinActividad, rangoExportar, segmento, textoEncaje, textoMeses, textoRangoMeses, textoRetiradas, textoUltimaImportacion } from './coberturaVista'

// Cobertura temporal (#328). Datos sintéticos.
describe('coberturaVista', () => {
  it('posiciona un tramo en porcentaje de la escala, con anchura mínima', () => {
    expect(segmento('2024-01-01', '2024-12-31', '2024-01-01', '2025-12-31').left).toBe(0)
    const mitad = segmento('2025-01-01', '2025-12-31', '2024-01-01', '2025-12-31')
    expect(mitad.left).toBeCloseTo(50.07, 1)
    expect(mitad.left + mitad.width).toBeCloseTo(100, 5)
    expect(segmento('2024-06-01', '2024-06-01', '2020-01-01', '2026-12-31').width).toBe(0.6)
  })

  it('una marca por año dentro de la escala', () => {
    expect(marcasAnio('2022-02-15', '2026-10-20').map(m => m.anio)).toEqual([2023, 2024, 2025, 2026])
    expect(marcasAnio('2026-06-25', '2026-10-20')).toEqual([])
  })



  it('textos y fechas para exportar', () => {
    const h = { desde: '2026-06-17', hasta: '2026-10-20', dias: 126, revisionId: null }
    expect(rangoExportar(h)).toBe('del 17 jun 2026 al 20 oct 2026')
    expect(fechasParaCopiar(h)).toBe('17/06/2026 – 20/10/2026')
    expect(textoEncaje({ tipo: 'deja_hueco', exchange: 'binance', desde: '2026-06-17', hasta: '2026-06-30', dias: 14 }))
      .toBe('Deja un hueco de 14 días en Binance del 17 jun 2026 al 30 jun 2026: si operaste entonces, exporta ese tramo.')
    expect(textoEncaje({ tipo: 'primera', exchange: 'binance', desde: '2022-02-15', hasta: '2026-06-16', dias: 126 }))
      .toBe('Primera importación de Binance: del 15 feb 2022 al 16 jun 2026; faltan 126 días hasta hoy.')
    expect(textoEncaje({ tipo: 'al_dia', exchange: 'bitvavo', desde: '2026-09-04', hasta: '2026-10-19', dias: 0 })).toBe('Pone Bitvavo al día hasta el 19 oct 2026.')
  })

  it('estado de las retiradas de Binance: avisa solo si falta o está incompleta (#548)', () => {
    expect(textoRetiradas(null)).toBeNull()
    expect(textoRetiradas({ estado: 'completa', retiros: 1, sinCubrir: 0, importaciones: [] })).toMatchObject({ ok: true })
    expect(textoRetiradas({ estado: 'falta', retiros: 3, sinCubrir: 3, importaciones: [] })).toMatchObject({ ok: false, texto: expect.stringContaining('Faltan las retiradas de Binance') })
    expect(textoRetiradas({ estado: 'falta', retiros: 1, sinCubrir: 1, importaciones: [] })?.texto).toContain('a tu retiro puede faltarle dirección')
    expect(textoRetiradas({ estado: 'falta', retiros: 3, sinCubrir: 3, importaciones: [] })?.texto).toContain('a tus 3 retiros pueden faltarles dirección')
    expect(textoRetiradas({ estado: 'completa', retiros: 1, sinCubrir: 0, importaciones: [] })?.texto).toContain('cubren tu 1 retiro.')
    expect(textoRetiradas({ estado: 'parcial', retiros: 4, sinCubrir: 1, importaciones: [] })?.texto).toContain('1 de 4 retiros')
  })
})

describe('cobertura enriquecida (#549)', () => {
  it('detecta los meses sin actividad entre el primero y el último', () => {
    expect(mesesSinActividad([{ mes: '2025-11' }, { mes: '2026-02' }])).toEqual(['2025-12', '2026-01'])
    expect(mesesSinActividad([{ mes: '2026-01' }, { mes: '2026-02' }])).toEqual([])
    expect(mesesSinActividad([{ mes: '2026-01' }])).toEqual([])
    expect(mesesSinActividad([])).toEqual([])
  })

  it('resume los meses con sus huecos', () => {
    expect(textoMeses([{ mes: '2026-01' }, { mes: '2026-04' }])).toBe('2 meses con actividad, sin ella: feb 2026, mar 2026')
    expect(textoMeses([{ mes: '2026-01' }, { mes: '2026-06' }])).toBe('2 meses con actividad, 4 sin ella')
    expect(textoMeses([{ mes: '2026-01' }])).toBe('1 mes con actividad')
  })

  it('avisa de reimportar solo pasados 30 días', () => {
    const ahora = new Date('2026-12-02T10:00:00Z')
    expect(avisoReimportar('2026-10-01T10:00:00Z', ahora)).toBe('Hace 62 días que no importas: exporta de nuevo para ponerte al día.')
    expect(avisoReimportar('2026-11-20T10:00:00Z', ahora)).toBeNull()
    expect(avisoReimportar('2026-11-02T10:00:00Z', ahora)).not.toBeNull()
    expect(avisoReimportar('2026-11-03T10:00:00Z', ahora)).toBeNull()
    expect(avisoReimportar(null, ahora)).toBeNull()
  })

  it('muestra la fecha de la última importación', () => {
    expect(textoUltimaImportacion('2026-10-03T08:00:00Z')).toContain('2026')
    expect(textoUltimaImportacion(undefined)).toBeNull()
  })
})

describe('textoRangoMeses (#726)', () => {
  it('nombra los meses de un tramo', () => {
    expect(textoRangoMeses(['2026-10'])).toBe('oct 2026')
    expect(textoRangoMeses(['2026-10', '2026-11', '2026-12'])).toBe('oct, nov y dic 2026')
    expect(textoRangoMeses(['2026-12', '2027-01'])).toBe('dic 2026 y ene 2027')
    expect(textoRangoMeses(['2026-11', '2026-12', '2027-01', '2027-02'])).toBe('de nov 2026 a feb 2027')
  })
})
