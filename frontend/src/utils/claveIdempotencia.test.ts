import { describe, expect, it } from 'vitest'
import { nuevaClaveIdempotencia } from './claveIdempotencia'

describe('nuevaClaveIdempotencia (#713)', () => {
  it('da 32 caracteres hexadecimales, distintos cada vez', () => {
    const a = nuevaClaveIdempotencia()
    expect(a).toMatch(/^[0-9a-f]{32}$/)
    expect(nuevaClaveIdempotencia()).not.toBe(a)
  })
})
