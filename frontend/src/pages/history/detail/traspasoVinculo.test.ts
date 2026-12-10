import { describe, expect, it } from 'vitest'
import { traspasoVinculo } from './traspasoVinculo'

const con = { id: 'x', operation_type: 'WITHDRAW', timestamp: '2024-02-01T10:00:00Z', amount: 1, asset: 'AAA', wallet_name: 'Wallet A' }

describe('traspasoVinculo (#693)', () => {
  it('sin traspaso no hay vínculo', () => {
    expect(traspasoVinculo(null)).toBeNull()
    expect(traspasoVinculo(undefined)).toBeNull()
  })

  it('la llegada apunta a su salida', () => {
    const v = traspasoVinculo({ rol: 'llegada', comision_implicita: 0, con })!
    expect(v.titulo).toBe('Salida del traspaso')
    expect(v.con.id).toBe('x')
    expect(v.detalle).toBe('Wallet A, 1 AAA')
  })

  it('la salida apunta a su llegada, sin repetir la comisión implícita', () => {
    const v = traspasoVinculo({ rol: 'salida', comision_implicita: 0.005, con: { ...con, operation_type: 'DEPOSIT_CRYPTO' } })!
    expect(v.titulo).toBe('Llegada del traspaso')
    expect(JSON.stringify(v)).not.toContain('comisión')
  })
})
