import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearImportSessionStorage, leerSesion, RESOLVED_OPS_SESSION_KEY } from './useImportSessionState'

// Lo catalogado o ignorado en la revisión sobrevive a recargar y a salir y volver (#725).
// El entorno de pruebas es node: se simula sessionStorage.
const guardado = new Map<string, string>()
beforeEach(() => {
  guardado.clear()
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => guardado.get(k) ?? null,
    setItem: (k: string, v: string) => { guardado.set(k, v) },
    removeItem: (k: string) => { guardado.delete(k) },
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('decisiones de la revisión en sessionStorage (#725)', () => {
  const ignorada = { 'Tipo raro': { operationTypeId: 'IGNORED', fields: {} } }

  it('recupera lo guardado', () => {
    guardado.set(RESOLVED_OPS_SESSION_KEY, JSON.stringify(ignorada))
    expect(leerSesion(RESOLVED_OPS_SESSION_KEY, {})).toEqual(ignorada)
  })
  it('sin nada guardado o con contenido roto devuelve el valor por defecto', () => {
    expect(leerSesion(RESOLVED_OPS_SESSION_KEY, {})).toEqual({})
    guardado.set(RESOLVED_OPS_SESSION_KEY, '{roto')
    expect(leerSesion(RESOLVED_OPS_SESSION_KEY, {})).toEqual({})
  })
  it('clearImportSessionStorage las borra', () => {
    guardado.set(RESOLVED_OPS_SESSION_KEY, JSON.stringify(ignorada))
    clearImportSessionStorage()
    expect(guardado.has(RESOLVED_OPS_SESSION_KEY)).toBe(false)
  })
})
