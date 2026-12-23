import { describe, expect, it } from 'vitest'
import { ALCANCE_BORRADO, RESUMEN_BORRADO } from './backup/textos'

// Textos de «Borrar todos los datos» (#723): dicen qué se borra, qué se conserva y cómo volver atrás.
describe('textos del borrado total', () => {
  it('la confirmación explica el alcance y la vuelta atrás', () => {
    expect(ALCANCE_BORRADO).toContain('Se borran')
    expect(ALCANCE_BORRADO).toContain('Se conservan los ajustes, las claves de servicio')
    expect(ALCANCE_BORRADO).toContain('Volver al estado anterior')
  })
  it('el resumen ya no dice «Irreversible»', () => {
    expect(RESUMEN_BORRADO).not.toMatch(/irreversible/i)
    expect(RESUMEN_BORRADO).toContain('puedes volver atrás')
  })
})
