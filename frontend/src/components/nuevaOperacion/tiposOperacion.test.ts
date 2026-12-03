import { describe, it, expect } from 'vitest'
import type { OperationType } from '../../api/portfolio'
import { campoDeSalida, conReciente, filtrarTipos, grupoDe, nombreFiscal, normalizar } from './tiposOperacion'

const op = (id: string, category: string, label: string, extra: Partial<OperationType> = {}): OperationType => ({
  id, category, label, description: `Descripción de ${label}`, helper: '', fiscalHelper: '', fiscalTreatment: 'NO_TAXABLE_EVENT',
  fifoEffect: 'NO_EFFECT', fields: [], badge: 'Sin efecto fiscal', badgeColor: 'gray', ...extra,
})

const TIPOS = [
  op('BUY_FIAT', 'ACQUISITION', 'Compra con EUR'),
  op('BUY_CRYPTO', 'ACQUISITION', 'Compra con criptoactivo'),
  op('AIRDROP', 'ACQUISITION', 'Airdrop'),
  op('SELL_FIAT', 'DISPOSITION', 'Venta a EUR'),
  op('LOST', 'DISPOSITION', 'Pérdida / Robo'),
  op('STAKING_REWARD', 'INCOME', 'Recompensa de Staking'),
  op('TRANSFER_INTERNAL', 'MOVEMENT', 'Transferencia entre wallets'),
  op('FEE_NETWORK', 'FEE', 'Comisión de red'),
  op('BUY', 'ACQUISITION', 'Compra importada', { editOnly: true }),
]

describe('grupoDe', () => {
  it('reparte por categoría y manda airdrop y fork a ingresos', () => {
    expect(TIPOS.map(grupoDe)).toEqual(['compras', 'compras', 'ingresos', 'ventas', 'ventas', 'ingresos', 'movimientos', 'movimientos', 'compras'])
  })
})

describe('nombreFiscal (#488)', () => {
  it('llama permuta a la compra o venta con cripto y deja la transferencia propia como «Transferencia»', () => {
    expect(nombreFiscal(TIPOS[1])).toBe('Permuta')
    expect(nombreFiscal(op('SELL_CRYPTO', 'DISPOSITION', 'Venta a criptoactivo'))).toBe('Permuta')
    expect(nombreFiscal(TIPOS[6])).toBe('Transferencia')
  })
  it('usa el nombre común del resto de pantallas', () => {
    expect(nombreFiscal(TIPOS[0])).toBe('Compra EUR')
    expect(nombreFiscal(TIPOS[4])).toBe('Pérdida')
  })
})

describe('filtrarTipos', () => {
  it('sin búsqueda ni grupo devuelve todos menos los de solo edición', () => {
    expect(filtrarTipos(TIPOS, '', null)).toHaveLength(8)
  })
  it('busca sin tildes ni mayúsculas, también por nombre fiscal', () => {
    expect(filtrarTipos(TIPOS, 'PERDIDA', null).map(o => o.id)).toEqual(['LOST'])
    expect(filtrarTipos(TIPOS, 'permuta', null).map(o => o.id)).toEqual(['BUY_CRYPTO'])
  })
  it('combina búsqueda y grupo', () => {
    expect(filtrarTipos(TIPOS, 'compra', 'compras').map(o => o.id)).toEqual(['BUY_FIAT', 'BUY_CRYPTO'])
    expect(filtrarTipos(TIPOS, 'compra', 'ventas')).toEqual([])
  })
  it('un texto con HTML se trata como texto y no encuentra nada', () => {
    expect(filtrarTipos(TIPOS, '<img src=x onerror=alert(1)>', null)).toEqual([])
  })
})

describe('conReciente', () => {
  it('pone el último delante, sin repetidos y con tope de 3', () => {
    expect(conReciente(['A', 'B', 'C'], 'B')).toEqual(['B', 'A', 'C'])
    expect(conReciente(['A', 'B', 'C'], 'D')).toEqual(['D', 'A', 'B'])
  })
})

describe('normalizar', () => {
  it('quita tildes y pasa a minúsculas', () => expect(normalizar('  Pérdida ')).toBe('perdida'))
})

describe('campoDeSalida', () => {
  it('apunta al campo de lo que sale de la wallet según el tipo', () => {
    expect(campoDeSalida({ id: 'SELL_FIAT', fifoEffect: 'CLOSE_LOT' })).toEqual({ asset: 'asset', amount: 'amount' })
    expect(campoDeSalida({ id: 'BUY_CRYPTO', fifoEffect: 'OPEN_AND_CLOSE_LOT' })).toEqual({ asset: 'cost_asset', amount: 'cost_amount' })
    expect(campoDeSalida({ id: 'FEE_NETWORK', fifoEffect: 'REDUCE_LOT' })).toEqual({ asset: 'fee_asset', amount: 'fee_amount' })
  })
  it('es null si la operación solo mete activo', () => {
    expect(campoDeSalida({ id: 'BUY_FIAT', fifoEffect: 'OPEN_LOT' })).toBeNull()
    expect(campoDeSalida({ id: 'DEPOSIT_FIAT', fifoEffect: 'NO_EFFECT' })).toBeNull()
  })
})
