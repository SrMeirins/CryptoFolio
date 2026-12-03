import { describe, it, expect } from 'vitest'
import type { FieldDefinition } from '../../api/portfolio'
import { bloqueDe } from './bloques'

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
