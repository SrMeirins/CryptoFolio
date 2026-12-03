import { describe, expect, it } from 'vitest'
import type { Wallet } from '../../api/portfolio'
import { opcionesWallet } from './opcionesWallet'

// Selector de wallet de «Nueva operación» (#551, #676). Datos sintéticos.
const w = (id: string, name: string): Wallet => ({ id, name, type: 'exchange', color: '#123456', is_system: false })
const wallets = [w('a', 'Alfa'), w('b', 'Beta'), w('c', 'Gamma')]

describe('opcionesWallet', () => {
  it('el destino no ofrece la wallet de origen', () => {
    expect(opcionesWallet(wallets, { excluir: 'a' }).map(o => o.id)).toEqual(['b', 'c'])
  })

  it('con saldo, primero las que tienen saldo del activo', () => {
    const saldo = (id: string) => (id === 'c' ? 2 : 0)
    expect(opcionesWallet(wallets, { saldo }).map(o => [o.id, o.saldo])).toEqual([['c', 2], ['a', 0], ['b', 0]])
  })

  it('la retirada añade «Wallet externa» al final', () => {
    const ops = opcionesWallet(wallets, { externa: true })
    expect(ops.at(-1)).toMatchObject({ id: '__externa__', nombre: 'Wallet externa' })
  })
})
