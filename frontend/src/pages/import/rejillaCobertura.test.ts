import { describe, expect, it } from 'vitest'
import { estadoExchange, rejillaMeses } from './rejillaCobertura'
import type { CoberturaExchange } from './types'

// Datos sintéticos.
const base: CoberturaExchange = {
  exchange: 'binance', desde: '2025-11-05', hasta: '2026-03-20',
  tramos: [{ desde: '2025-11-05', hasta: '2026-03-20', transacciones: 9, importaciones: [{ importId: 'a', archivo: 'a.csv', nuevo: false, desde: '2025-11-05', hasta: '2026-03-20' }] }],
  huecos: [{ desde: '2026-01-10', hasta: '2026-01-31', dias: 22, revisionId: null }],
  pendiente: null,
  meses: [{ mes: '2025-11', n: 3 }, { mes: '2025-12', n: 3 }, { mes: '2026-02', n: 2 }, { mes: '2026-03', n: 1 }],
  ultimaImportacion: '2026-03-21T10:00:00Z',
}
const estados = (c: CoberturaExchange) => rejillaMeses(c).flatMap(f => f.celdas).filter(x => x.estado !== 'fuera').map(x => `${x.mes}:${x.estado}`)

describe('rejillaMeses (#549)', () => {
  it('marca actividad, hueco y el resto fuera del periodo, por años de 12 meses', () => {
    const filas = rejillaMeses(base)
    expect(filas.map(f => f.anio)).toEqual([2025, 2026])
    expect(filas.every(f => f.celdas.length === 12)).toBe(true)
    expect(estados(base)).toEqual(['2025-11:actividad', '2025-12:actividad', '2026-01:falta', '2026-02:actividad', '2026-03:actividad'])
  })
  it('un hueco revisado cuenta como cubierto', () => {
    const c = { ...base, huecos: [{ ...base.huecos[0], revisionId: 'r1' }] }
    expect(estados(c)).toContain('2026-01:cubierto')
  })
  it('el pendiente extiende la escala hasta hoy y marca los meses sin datos', () => {
    const c = { ...base, pendiente: { desde: '2026-03-21', hasta: '2026-05-10', dias: 51, revisionId: null } }
    expect(estados(c).slice(-2)).toEqual(['2026-04:falta', '2026-05:falta'])
  })
  it('marca como nuevo el mes que aporta un archivo en revisión', () => {
    const c = { ...base, tramos: [{ ...base.tramos[0], importaciones: [{ importId: null, archivo: 'n.csv', nuevo: true, desde: '2026-02-01', hasta: '2026-03-20' }] }] }
    expect(estados(c)).toContain('2026-02:nuevo')
    expect(estados(c)).toContain('2025-12:actividad')
  })
})

describe('estadoExchange (#549)', () => {
  it('cuenta como falta un hueco que solo toca parte de un mes con operaciones', () => {
    const c = { ...base, huecos: [], pendiente: { desde: '2026-03-21', hasta: '2026-03-25', dias: 5, revisionId: null } }
    expect(estadoExchange(c, new Date('2026-03-25T10:00:00Z'))).toMatchObject({ tipo: 'faltan', mesesFalta: 1 })
  })
  it('un mes con archivos antiguos y nuevos no se marca como nuevo', () => {
    const imps = [{ importId: 'a', archivo: 'a.csv', nuevo: false, desde: '2026-02-01', hasta: '2026-02-28' }, { importId: null, archivo: 'n.csv', nuevo: true, desde: '2026-02-10', hasta: '2026-03-20' }]
    const c = { ...base, tramos: [{ ...base.tramos[0], importaciones: imps }] }
    expect(estados(c)).toContain('2026-02:actividad')
    expect(estados(c)).toContain('2026-03:nuevo')
  })
  const ahora = new Date('2026-03-25T10:00:00Z')
  it('faltan meses', () => expect(estadoExchange(base, ahora)).toMatchObject({ tipo: 'faltan', texto: 'Faltan 1 mes', mesesFalta: 1 }))
  it('al día si no falta nada y la importación es reciente', () => {
    expect(estadoExchange({ ...base, huecos: [] }, ahora)).toMatchObject({ tipo: 'al_dia', texto: 'Al día' })
  })
  it('reimportar si no falta nada pero la última importación es antigua', () => {
    expect(estadoExchange({ ...base, huecos: [], ultimaImportacion: '2026-01-01T00:00:00Z' }, ahora)).toMatchObject({ tipo: 'reimportar', texto: 'Reimportar' })
  })
})
