import { describe, expect, it } from 'vitest'
import { periodoArchivo, textoNadaNuevo } from './revisionTextos'

describe('revisionTextos (#549)', () => {
  it('periodo con fechas legibles, sin ISO', () => {
    expect(periodoArchivo({ from: '2026-11-03', to: '2026-11-05' })).toBe('Del 3 nov 2026 al 5 nov 2026')
    expect(periodoArchivo({ from: '2026-11-03T10:00:00Z', to: '2026-11-03T12:00:00Z' })).toBe('El 3 nov 2026')
    expect(periodoArchivo(null)).toBeNull()
  })
  it('sin repetidas no dice «Las 0 operaciones»', () => {
    expect(textoNadaNuevo(0, false, null)).toBe('No hay operaciones nuevas en este archivo.')
    expect(textoNadaNuevo(1, false, 'El 3 nov 2026')).toBe('La operación de este archivo (el 3 nov 2026) ya estaba en tu historial. No hay nada nuevo que importar.')
    expect(textoNadaNuevo(1200, true, null)).toContain('Las 1.200 operaciones de estos archivos ya estaban')
  })
})
