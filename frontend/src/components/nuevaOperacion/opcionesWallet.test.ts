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

  it('con saldo, de mayor a menor saldo y después las vacías por nombre', () => {
    const saldo = (id: string) => (id === 'c' ? 2 : id === 'b' ? 5 : 0)
    expect(opcionesWallet([...wallets, w('d', 'Aaa')], { saldo }).map(o => [o.id, o.saldo])).toEqual([['b', 5], ['c', 2], ['d', 0], ['a', 0]])
  })

  it('la retirada añade «Wallet externa» al final', () => {
    const ops = opcionesWallet(wallets, { externa: true })
    expect(ops.at(-1)).toMatchObject({ id: '__externa__', nombre: 'Wallet externa' })
  })
})
