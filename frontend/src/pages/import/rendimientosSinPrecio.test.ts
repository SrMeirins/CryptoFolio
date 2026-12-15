import { describe, expect, it } from 'vitest'
import { preciosValidos } from './rendimientosSinPrecio'

// Precios del panel de rendimientos sin precio (#707). Datos sintéticos.
describe('preciosValidos', () => {
  const filas = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]

  it('solo guarda los precios positivos de las filas indicadas', () => {
    expect(preciosValidos(filas, { a: 2.5, b: null, c: 0, d: Number.NaN })).toEqual([{ id: 'a', pricePerUnit: 2.5 }])
  })

  it('ignora un precio negativo y las filas sin tocar', () => {
    expect(preciosValidos(filas, { b: -1 })).toEqual([])
  })

  it('ignora precios de filas que ya no están en la lista', () => {
    expect(preciosValidos([{ id: 'a' }], { a: 1, z: 3 })).toEqual([{ id: 'a', pricePerUnit: 1 }])
  })
})
