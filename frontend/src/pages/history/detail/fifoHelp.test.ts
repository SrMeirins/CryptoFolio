import { describe, expect, it } from 'vitest'
import { fifoHelp } from './fifoHelp'

// Ayuda «Cómo actúa el FIFO» por tipo (#556).
const text = (o: Parameters<typeof fifoHelp>[0]) => fifoHelp(o).join(' ')

describe('fifoHelp (#556)', () => {
  it('venta: lotes más antiguos, resultado y FIFO global con reubicación', () => {
    const t = text({ operation_type: 'SELL', asset: 'AAA', cost_asset: 'EUR' })
    expect(t).toContain('lotes más antiguos')
    expect(t).toContain('se reubica')
  })

  it('permuta: transmisión y adquisición a la vez', () => {
    expect(text({ operation_type: 'BUY_CRYPTO', asset: 'AAA', cost_asset: 'BBB' })).toContain('a la vez la transmisión')
  })

  it('compra, traslado y rendimiento', () => {
    expect(text({ operation_type: 'BUY', asset: 'AAA', cost_asset: 'EUR' })).toContain('abre un lote')
    expect(text({ operation_type: 'WITHDRAW', asset: 'AAA', destination_wallet_id: 'w', destination_wallet_name: 'Fría' })).toContain('no tiene efecto fiscal')
    expect(text({ operation_type: 'STAKING_REWARD', asset: 'AAA' })).toContain('valor de mercado del día')
  })

  it('margen: préstamo y devolución, con el exceso como intereses', () => {
    expect(text({ operation_type: 'MARGIN_BORROW', asset: 'AAA' })).toContain('abre un lote')
    expect(text({ operation_type: 'MARGIN_REPAY', asset: 'AAA' })).toContain('el exceso son intereses')
    // Los intereses se transmiten a valor de mercado, no con pérdida igual al coste (#705).
    expect(text({ operation_type: 'MARGIN_BORROW', asset: 'AAA' })).toContain('a su valor de mercado')
    expect(text({ operation_type: 'MARGIN_REPAY', asset: 'AAA' })).toContain('a su valor de mercado')
    // La comisión de la devolución en cripto también se transmite (#879).
    expect(text({ operation_type: 'MARGIN_REPAY', asset: 'AAA' })).toContain('en el mismo activo o en otro')
    expect(text({ operation_type: 'MARGIN_REPAY', asset: 'AAA' })).toContain('incluye juntos los intereses y la comisión')
  })

  it('euros e ignoradas no mueven lotes', () => {
    expect(text({ operation_type: 'DEPOSIT_FIAT', asset: 'EUR' })).toContain('no mueve lotes')
    expect(text({ operation_type: 'IGNORED', asset: 'AAA' })).toContain('no mueve lotes')
  })

  it('depósito de cripto: suelto abre lote; el que es llegada de un traslado registrado no (#681)', () => {
    expect(text({ operation_type: 'DEPOSIT_CRYPTO', asset: 'AAA' })).toContain('abre un lote al precio de mercado')
    const t = text({ operation_type: 'DEPOSIT_CRYPTO', asset: 'AAA', traspaso_salida_id: 's' })
    expect(t).toContain('no abre un lote nuevo')
    expect(t).not.toContain('abre un lote al precio de mercado')
    expect(t).toContain('precio revisado del depósito o, si no lo tiene, al de mercado')
    expect(t).not.toContain('traslado')
  })

  it('salida con comisión implícita: explica que es la diferencia con lo que llegó (#681)', () => {
    const t = text({ operation_type: 'WITHDRAW', asset: 'AAA', destination_wallet_id: 'w', comision_implicita: 0.02 })
    expect(t).toContain('llegó algo menos')
    expect(text({ operation_type: 'WITHDRAW', asset: 'AAA', destination_wallet_id: 'w' })).not.toContain('llegó algo menos')
  })
})
