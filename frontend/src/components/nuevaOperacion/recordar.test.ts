import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { camposRecordados, comisionSugerida, recordar } from './recordar'

// Últimas elecciones de «Nueva operación» (#551). Datos sintéticos.
describe('recordar las últimas elecciones', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } })
  })
  afterEach(() => { vi.unstubAllGlobals() })
  const pide = new Set(['from_wallet', 'to_wallet', 'fee_asset'])
  const validas = new Set(['w-a', 'w-b'])

  it('sin nada guardado, no propone nada', () => {
    expect(camposRecordados('TRANSFER', pide, validas)).toEqual({})
    expect(comisionSugerida('BTC')).toBeNull()
  })

  it('recuerda por tipo las wallets y el activo de la comisión', () => {
    recordar('TRANSFER', { from_wallet: 'w-a', to_wallet: 'w-b', fee_asset: 'bnb' })
    expect(camposRecordados('TRANSFER', pide, validas)).toEqual({ from_wallet: 'w-a', to_wallet: 'w-b', fee_asset: 'BNB' })
    expect(camposRecordados('BUY_FIAT', pide, validas)).toEqual({})
  })

  it('no propone una wallet que ya no existe ni un campo que el tipo no pide', () => {
    recordar('TRANSFER', { from_wallet: 'w-borrada', to_wallet: 'w-b' })
    expect(camposRecordados('TRANSFER', new Set(['from_wallet']), validas)).toEqual({})
  })

  it('la última comisión de red de un traspaso o retirada se sugiere por activo', () => {
    recordar('TRANSFER', { asset: 'btc', fee_amount: 0.0002 })
    expect(comisionSugerida('BTC')).toBe(0.0002)
    recordar('BUY_FIAT', { asset: 'eth', fee_amount: 1 })
    expect(comisionSugerida('ETH')).toBeNull()
  })

  it('con el almacenamiento bloqueado no lanza ni propone nada', () => {
    const boom = () => { throw new DOMException('bloqueado', 'SecurityError') }
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom })
    expect(() => recordar('TRANSFER', { from_wallet: 'w-a' })).not.toThrow()
    expect(camposRecordados('TRANSFER', pide, validas)).toEqual({})
  })

  it('un almacenamiento corrupto o con valores raros no rompe nada', () => {
    localStorage.setItem('cryptofolio.nuevaOperacion.ultimas', '{roto')
    expect(camposRecordados('TRANSFER', pide, validas)).toEqual({})
    localStorage.setItem('cryptofolio.nuevaOperacion.ultimas', JSON.stringify({ porTipo: { TRANSFER: { from_wallet: '<img src=x>' } }, comisionRed: { BTC: 'mucho' } }))
    expect(camposRecordados('TRANSFER', pide, new Set(['<img src=x>']))).toEqual({})
    expect(comisionSugerida('BTC')).toBeNull()
  })
})
