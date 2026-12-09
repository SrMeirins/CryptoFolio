import { describe, expect, it } from 'vitest'
import { traspasoVinculo } from './traspasoVinculo'

const con = { id: 'x', operation_type: 'WITHDRAW', timestamp: '2024-02-01T10:00:00Z', amount: 1, asset: 'AAA', wallet_name: 'Wallet A' }

describe('traspasoVinculo (#693)', () => {
  it('sin traspaso no hay vínculo', () => {
    expect(traspasoVinculo(null, 'AAA')).toBeNull()
    expect(traspasoVinculo(undefined, 'AAA')).toBeNull()
  })

  it('la llegada apunta a su salida', () => {
    const v = traspasoVinculo({ rol: 'llegada', comision_implicita: 0, con }, 'AAA')!
    expect(v.titulo).toBe('Salida del traslado')
    expect(v.con.id).toBe('x')
    expect(v.detalle).toContain('Wallet A')
    expect(v.comision).toBeNull()
  })

  it('la salida apunta a su llegada y avisa de la comisión implícita', () => {
    const v = traspasoVinculo({ rol: 'salida', comision_implicita: 0.005, con: { ...con, operation_type: 'DEPOSIT_CRYPTO' } }, 'AAA')!
    expect(v.titulo).toBe('Llegada del traslado')
    expect(v.comision).toMatch(/0,005 AAA.*comisión de red/)
  })

  it('la llegada no repite la comisión', () => {
    expect(traspasoVinculo({ rol: 'llegada', comision_implicita: 0.005, con }, 'AAA')!.comision).toBeNull()
  })
})
