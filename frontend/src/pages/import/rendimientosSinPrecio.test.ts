import { describe, expect, it } from 'vitest'
import { precioInvalido, preciosValidos } from './rendimientosSinPrecio'

// Precios del panel de rendimientos sin precio (#707). Datos sintéticos.
describe('preciosValidos', () => {
  const filas = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]

  it('guarda los precios positivos y el 0, que es un precio real (decisión A)', () => {
    expect(preciosValidos(filas, { a: 2.5, b: null, c: 0, d: Number.NaN }))
      .toEqual([{ id: 'a', pricePerUnit: 2.5 }, { id: 'c', pricePerUnit: 0 }])
  })

  it('ignora un precio negativo y las filas sin tocar', () => {
    expect(preciosValidos(filas, { b: -1 })).toEqual([])
  })

  it('ignora precios de filas que ya no están en la lista', () => {
    expect(preciosValidos([{ id: 'a' }], { a: 1, z: 3 })).toEqual([{ id: 'a', pricePerUnit: 1 }])
  })
})

describe('precioInvalido', () => {
  it('solo un negativo o un valor no numérico es inválido; vacío y 0 no', () => {
    expect(precioInvalido(-0.01)).toBe(true)
    expect(precioInvalido(Number.NaN)).toBe(true)
    expect(precioInvalido(0)).toBe(false)
    expect(precioInvalido(null)).toBe(false)
    expect(precioInvalido(undefined)).toBe(false)
    expect(precioInvalido(3)).toBe(false)
  })
})
