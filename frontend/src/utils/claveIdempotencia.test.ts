import { describe, expect, it } from 'vitest'
import { ClavesDeAlta, nuevaClaveIdempotencia } from './claveIdempotencia'

describe('nuevaClaveIdempotencia (#713)', () => {
  it('da 32 caracteres hexadecimales, distintos cada vez', () => {
    const a = nuevaClaveIdempotencia()
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(nuevaClaveIdempotencia()).not.toBe(a)
  })
})

describe('ClavesDeAlta (#713)', () => {
  it('los mismos datos conservan la clave; otros datos, o los mismos tras guardar, llevan otra', () => {
    const claves = new ClavesDeAlta()
    const a = claves.de({ amount: 1 })
    expect(claves.de({ amount: 1 })).toBe(a)
    expect(claves.de({ amount: 2 })).not.toBe(a)
    expect(claves.de({ amount: 1 })).toBe(a)
    claves.olvidar()
    expect(claves.de({ amount: 1 })).not.toBe(a)
  })
})
