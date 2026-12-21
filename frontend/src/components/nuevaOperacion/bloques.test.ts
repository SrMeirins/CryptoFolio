import { describe, it, expect } from 'vitest'
import type { FieldDefinition } from '../../api/portfolio'
import { bloqueDe, filasDe } from './bloques'

const campo = (name: string, required: boolean): FieldDefinition => ({ name, label: name, required, type: 'text' }) as FieldDefinition

describe('bloqueDe (#551)', () => {
  it('reparte los campos habituales en qué, cuánto, cuándo y dónde', () => {
    expect(bloqueDe(campo('asset', true))).toBe('que')
    expect(bloqueDe(campo('amount', true))).toBe('cuanto')
    expect(bloqueDe(campo('price_eur', false))).toBe('cuanto')
    expect(bloqueDe(campo('timestamp', true))).toBe('cuando')
    expect(bloqueDe(campo('from_wallet', true))).toBe('donde')
  })
  it('lo opcional que no es de los bloques va a «Más datos»', () => {
    for (const n of ['exchange', 'tx_hash', 'notes']) expect(bloqueDe(campo(n, false))).toBe('mas')
    expect(bloqueDe(campo('fee_asset', false))).toBe('mas')
    expect(bloqueDe(campo('fee_amount', false))).toBe('mas')
  })
  it('un campo obligatorio nunca queda plegado, ni la comisión de los tipos de comisión', () => {
    expect(bloqueDe(campo('fee_asset', true))).toBe('que')
    expect(bloqueDe(campo('fee_amount', true))).toBe('cuanto')
    expect(bloqueDe(campo('campo_nuevo', true))).toBe('que')
  })
})

describe('filasDe (#551, #676)', () => {
  const c = (name: string, required = true) => campo(name, required)
  const nombres = (filas: FieldDefinition[][]) => filas.map(f => f.map(x => x.name))

  it('traspaso: activo y cantidad, wallets juntas, y la comisión a la vista junto a la fecha', () => {
    const fields = [c('timestamp'), c('from_wallet'), c('to_wallet'), c('asset'), c('amount'), c('fee_amount', false), c('tx_hash', false)]
    expect(nombres(filasDe(fields, 'TRANSFER'))).toEqual([['asset', 'amount'], ['from_wallet', 'to_wallet'], ['timestamp', 'fee_amount']])
  })

  it('compra: activo y cantidad, el importe, y la wallet junto a la fecha; la comisión plegada', () => {
    const fields = [c('timestamp'), c('asset'), c('amount'), c('cost_amount', false), c('fee_asset', false), c('fee_amount', false), c('from_wallet')]
    expect(nombres(filasDe(fields, 'BUY_FIAT'))).toEqual([['asset', 'amount'], ['cost_amount', 'from_wallet'], ['timestamp']])
  })

  it('venta: el mismo orden que la compra, el activo antes que la wallet (#551)', () => {
    const fields = [c('timestamp'), c('from_wallet'), c('asset'), c('amount'), c('cost_amount', false), c('fee_asset', false), c('fee_amount', false)]
    expect(nombres(filasDe(fields, 'SELL_FIAT'))).toEqual([['asset', 'amount'], ['cost_amount', 'from_wallet'], ['timestamp']])
  })

  it('pérdida: «Pérdida justificada» a la vista, no en «Más datos» (#708)', () => {
    const fields = [c('timestamp'), c('asset'), c('amount'), c('from_wallet'), c('perdida_justificada', false), c('tx_hash', false), c('notes', false)]
    expect(nombres(filasDe(fields, 'LOST'))).toEqual([['asset', 'amount'], ['from_wallet', 'timestamp'], ['perdida_justificada']])
  })
})
