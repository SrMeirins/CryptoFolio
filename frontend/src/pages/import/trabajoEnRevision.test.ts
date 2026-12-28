import { describe, expect, it } from 'vitest'
import { hayTrabajoEnRevision } from './trabajoEnRevision'

const vacio = { resolvedOps: {}, withdrawalDestinations: {}, depositCosts: {} }
const ignorada = { resolvedOps: { 'Tipo raro': { operationTypeId: 'IGNORED', fields: {} } } }

describe('hayTrabajoEnRevision (#725)', () => {
  it('sin asignaciones no hay trabajo', () => {
    expect(hayTrabajoEnRevision('preview', vacio)).toBe(false)
  })
  it('una operación ignorada o catalogada cuenta como trabajo', () => {
    expect(hayTrabajoEnRevision('preview', { ...vacio, ...ignorada })).toBe(true)
    expect(hayTrabajoEnRevision('catalog', { ...vacio, ...ignorada })).toBe(true)
  })
  it('un destino de retirada o un coste de depósito cuentan como trabajo', () => {
    expect(hayTrabajoEnRevision('preview', { ...vacio, withdrawalDestinations: { AAA: 'w1' } })).toBe(true)
    expect(hayTrabajoEnRevision('preview', { ...vacio, depositCosts: { k: null } })).toBe(true)
  })
  it('una entrada sin tipo no cuenta, como no se envía', () => {
    expect(hayTrabajoEnRevision('preview', { ...vacio, resolvedOps: { x: { fields: {} } as never } })).toBe(false)
  })
  it('fuera de la revisión no avisa aunque haya restos guardados', () => {
    for (const stage of ['upload', 'progress', 'done'])
      expect(hayTrabajoEnRevision(stage, { ...vacio, ...ignorada })).toBe(false)
  })
})
