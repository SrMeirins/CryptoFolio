import { describe, it, expect } from 'vitest'
import { diaLegible, diaUtc, nombreFuente, textoPrecio } from './precio'

describe('textoPrecio (#551)', () => {
  it('un texto para cada estado', () => {
    expect(textoPrecio({ tipo: 'pendiente' })).toBe('Sin precio: se calculará al guardar')
    expect(textoPrecio({ tipo: 'consultando' })).toBe('Consultando el precio del día…')
    expect(textoPrecio({ tipo: 'sin_precio' })).toBe('No disponible, introdúcelo')
    expect(textoPrecio({ tipo: 'a_mano' })).toBe('Introducido a mano')
  })
  it('el obtenido es el precio por unidad del activo, con fuente y día UTC (#551)', () => {
    const t = textoPrecio({ tipo: 'obtenido', precio: 100, fuente: 'Binance', fecha: '2026-12-03' }, 'BTC')
    expect(t).toMatch(/^Precio del día: .*100.* por BTC \(Binance, 3 dic 2026 en UTC\)$/)
  })
  it('el día del precio es el día UTC del instante, como en el motor (#551)', () => {
    // 00:30 en Madrid del 4 de diciembre son las 23:30 UTC del 3.
    expect(diaUtc('2026-12-03T23:30:00.000Z')).toBe('2026-12-03')
    expect(diaUtc('no')).toBe('')
  })
})

describe('nombreFuente y diaLegible', () => {
  it('nombra las fuentes conocidas y deja pasar las demás', () => {
    expect(nombreFuente('coingecko')).toBe('CoinGecko')
    expect(nombreFuente('otra')).toBe('otra')
    expect(nombreFuente(null)).toBe('Binance')
  })
  it('un día inválido se deja tal cual', () => expect(diaLegible('mañana')).toBe('mañana'))
})
