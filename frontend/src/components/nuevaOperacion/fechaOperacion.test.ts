import { describe, expect, it } from 'vitest'
import { avisoFecha } from './fechaOperacion'

describe('avisoFecha (#720)', () => {
  const ahora = Date.parse('2026-06-01T12:00:00Z')
  it('avisa por debajo de 2009 y por encima del margen de 5 minutos', () => {
    expect(avisoFecha('2008-12-31T23:59:59Z', ahora)).toMatch(/anterior al 1 de enero de 2009/)
    expect(avisoFecha('2009-01-01T00:00:00Z', ahora)).toBeNull()
    expect(avisoFecha('2026-06-01T12:04:59Z', ahora)).toBeNull()
    expect(avisoFecha('2026-06-01T12:05:01Z', ahora)).toMatch(/futura/)
  })
  it('sin valor o con un valor no válido no avisa', () => {
    expect(avisoFecha('', ahora)).toBeNull()
    expect(avisoFecha(undefined, ahora)).toBeNull()
    expect(avisoFecha('no-fecha', ahora)).toBeNull()
  })
})
