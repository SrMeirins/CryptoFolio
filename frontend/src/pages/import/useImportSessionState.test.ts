import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearImportSessionStorage, FIRMA_KEY, leerSesion, RESOLVED_OPS_SESSION_KEY, soloCostes, soloDestinos, soloResueltas,
} from './useImportSessionState'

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

const K = RESOLVED_OPS_SESSION_KEY
const ignorada = { 'Tipo raro': { operationTypeId: 'IGNORED', fields: {} } }

describe('decisiones de la revisión en sessionStorage (#725)', () => {
  it('recupera lo guardado', () => {
    guardado.set(K, JSON.stringify(ignorada))
    expect(leerSesion(K, soloResueltas)).toEqual(ignorada)
  })

  it('sin nada guardado devuelve {}', () => {
    expect(leerSesion(K, soloResueltas)).toEqual({})
  })

  it.each(['null', '[]', '5', 'texto', '"cadena"', '{roto', 'true'])('contenido ajeno %s devuelve {}', raw => {
    guardado.set(K, raw)
    expect(leerSesion(K, soloResueltas)).toEqual({})
    expect(leerSesion(K, soloCostes)).toEqual({})
    expect(leerSesion(K, soloDestinos)).toEqual({})
  })

  it('descarta las entradas mal formadas de las decisiones', () => {
    guardado.set(K, JSON.stringify({
      ...ignorada, x: null, y: 3, z: { operationTypeId: 7, fields: {} }, w: { operationTypeId: 'A' }, v: { operationTypeId: 'A', fields: [] },
    }))
    expect(leerSesion(K, soloResueltas)).toEqual(ignorada)
  })

  it('costes: solo número o null; destinos: solo texto', () => {
    expect(soloCostes({ a: 1.5, b: null, c: '2', d: {}, e: undefined })).toEqual({ a: 1.5, b: null })
    expect(soloDestinos({ a: 'w1', b: 2, c: null })).toEqual({ a: 'w1' })
  })

  it('clearImportSessionStorage borra las tres claves y la firma (estado tras importar con éxito)', () => {
    guardado.set(K, JSON.stringify(ignorada))
    guardado.set('import_withdrawal_dest', '{"A":"w"}')
    guardado.set('import_deposit_costs', '{"k":1}')
    guardado.set(FIRMA_KEY, 'f|1|2')
    clearImportSessionStorage()
    expect([...guardado.keys()]).toEqual([])
  })
})
