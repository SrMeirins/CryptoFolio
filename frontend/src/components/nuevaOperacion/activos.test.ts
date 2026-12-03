import { describe, it, expect } from 'vitest'
import { filtrarActivos, hashValido, opcionesConSaldo, opcionesConocidas, simboloValido } from './activos'

const CONOCIDOS = [{ symbol: 'BTC', name: 'Bitcoin' }, { symbol: 'ETH', name: 'Ethereum' }, { symbol: 'WBTC', name: 'Wrapped Bitcoin' }, { symbol: 'XRP', name: 'XRP' }]
const SALDOS = [
  { asset: 'BTC', wallet_id: 'w1', saldo: 0.5 }, { asset: 'BTC', wallet_id: 'w2', saldo: 2 },
  { asset: 'ETH', wallet_id: 'w1', saldo: 3 }, { asset: 'NUEVO', wallet_id: 'w2', saldo: 1 },
]

describe('opcionesConocidas', () => {
  it('une Ajustes y cartera sin repetir y ordena por símbolo', () => {
    expect(opcionesConocidas(CONOCIDOS, SALDOS).map(o => o.symbol)).toEqual(['BTC', 'ETH', 'NUEVO', 'WBTC', 'XRP'])
  })
})

describe('opcionesConSaldo', () => {
  it('solo los activos con saldo en esa wallet, con su saldo', () => {
    expect(opcionesConSaldo(CONOCIDOS, SALDOS, 'w1')).toEqual([{ symbol: 'BTC', name: 'Bitcoin', saldo: 0.5 }, { symbol: 'ETH', name: 'Ethereum', saldo: 3 }])
    expect(opcionesConSaldo(CONOCIDOS, SALDOS, 'w2').map(o => o.symbol)).toEqual(['BTC', 'NUEVO'])
  })
  it('sin wallet elegida no ofrece nada', () => {
    expect(opcionesConSaldo(CONOCIDOS, SALDOS, '')).toEqual([])
  })
  it('al editar devuelve al saldo lo que consumía la operación original', () => {
    const o = opcionesConSaldo(CONOCIDOS, SALDOS, 'w1', { asset: 'XRP', walletId: 'w1', cantidad: 10 })
    expect(o.find(x => x.symbol === 'XRP')?.saldo).toBe(10)
    expect(opcionesConSaldo(CONOCIDOS, SALDOS, 'w1', { asset: 'BTC', walletId: 'w1', cantidad: 1 }).find(x => x.symbol === 'BTC')?.saldo).toBe(1.5)
  })
})

describe('filtrarActivos', () => {
  const todas = opcionesConocidas(CONOCIDOS, [])
  it('busca por símbolo y por nombre, sin tildes ni mayúsculas', () => {
    expect(filtrarActivos(todas, 'bitcoin').map(o => o.symbol)).toEqual(['BTC', 'WBTC'])
    expect(filtrarActivos(todas, 'eth').map(o => o.symbol)).toEqual(['ETH'])
  })
  it('pone primero la coincidencia exacta y las que empiezan por lo escrito', () => {
    expect(filtrarActivos(todas, 'btc').map(o => o.symbol)).toEqual(['BTC', 'WBTC'])
  })
  it('sin texto devuelve todas; sin coincidencias, vacío', () => {
    expect(filtrarActivos(todas, '')).toHaveLength(4)
    expect(filtrarActivos(todas, 'zzzz')).toEqual([])
  })
})

describe('validaciones', () => {
  it('símbolo: letras y cifras, 1 a 20', () => {
    expect(simboloValido('BTC')).toBe(true)
    expect(simboloValido('')).toBe(false)
    expect(simboloValido('bitcoin')).toBe(false)
    expect(simboloValido('<B>')).toBe(false)
    expect(simboloValido('A'.repeat(21))).toBe(false)
  })
  it('hash: vacío o caracteres de hash, hasta 128', () => {
    expect(hashValido('')).toBe(true)
    expect(hashValido('0xAbC123')).toBe(true)
    expect(hashValido('con espacios')).toBe(false)
    expect(hashValido('<script>')).toBe(false)
    expect(hashValido('a'.repeat(129))).toBe(false)
  })
})
