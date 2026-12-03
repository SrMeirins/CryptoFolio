import { describe, it, expect } from 'vitest'
import { diaLegible, nombreFuente, textoPrecio } from './precio'

describe('textoPrecio (#551)', () => {
  it('un texto para cada estado', () => {
    expect(textoPrecio({ tipo: 'pendiente' })).toBe('Sin precio: se calculará al guardar')
    expect(textoPrecio({ tipo: 'consultando' })).toBe('Consultando...')
    expect(textoPrecio({ tipo: 'sin_precio' })).toBe('No disponible, introdúcelo')
    expect(textoPrecio({ tipo: 'a_mano' })).toBe('Introducido a mano')
  })
  it('el obtenido lleva precio, fuente y el día', () => {
    const t = textoPrecio({ tipo: 'obtenido', precio: 100, fuente: 'Binance', fecha: '2026-12-03' })
    expect(t).toContain('Obtenido: ')
    expect(t).toContain('Binance, precio del día 3 dic 2026')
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
