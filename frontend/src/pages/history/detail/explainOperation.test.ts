import { describe, expect, it } from 'vitest'
import { makeTx } from '../../../test/fixtures/transaction'
import { accountLabel, explainOperation } from './explainOperation'

// Frase explicativa por tipo de operación (#556), con datos sintéticos.
// El formato de dinero separa el símbolo con un espacio duro: se normaliza para leer las frases.
const tx = (o: Parameters<typeof makeTx>[0]) => explainOperation(makeTx({ wallet_name: 'Exchange X', ...o })).replace(/\u00a0/g, ' ')

describe('explainOperation (#556)', () => {
  it('depósito de cripto que es la llegada de un traslado registrado (#681)', () => {
    expect(tx({ operation_type: 'DEPOSIT_CRYPTO', asset: 'AAA', amount: '1', traspaso_salida_id: 's', traspaso_origen_wallet_name: 'Fría' }))
      .toBe('Recibiste 1 AAA en Exchange X desde Fría, otra wallet tuya.')
    expect(tx({ operation_type: 'DEPOSIT_CRYPTO', asset: 'AAA', amount: '1', traspaso_salida_id: 's' }))
      .toBe('Recibiste 1 AAA en Exchange X desde otra wallet tuya.')
    expect(tx({ operation_type: 'DEPOSIT_CRYPTO', asset: 'AAA', amount: '1' })).toBe('Depositaste 1 AAA en Exchange X.')
  })

  it('salida sin comisión apuntada: dice lo que llegó y que la diferencia es la comisión de red (#681)', () => {
    expect(tx({ operation_type: 'WITHDRAW', asset: 'AAA', amount: '5', destination_wallet_name: 'Fría', comision_implicita: 0.02 }))
      .toBe('Moviste 5 AAA de Exchange X a Fría, otra wallet tuya. Llegaron 4,98 AAA: la diferencia de 0,02 AAA se trata como comisión de red.')
  })

  it('venta a euros: lo vendido, dónde y por cuánto', () => {
    expect(tx({ operation_type: 'SELL', asset: 'AAA', amount: '0.5', cost_asset: 'EUR', cost_amount: '1000' }))
      .toBe('Vendiste 0,5 AAA en Exchange X por 1.000,00 €.')
  })

  it('compra con euros', () => {
    expect(tx({ operation_type: 'BUY', asset: 'AAA', amount: '2', cost_asset: 'EUR', cost_amount: '50' }))
      .toBe('Compraste 2 AAA en Exchange X por 50,00 €.')
  })

  it('comprar euros entregando cripto es una venta (#488)', () => {
    expect(tx({ operation_type: 'BUY', asset: 'EUR', amount: '100', cost_asset: 'AAA', cost_amount: '3' }))
      .toBe('Vendiste 3 AAA en Exchange X por 100,00 €.')
  })

  it('cripto por cripto es una permuta', () => {
    expect(tx({ operation_type: 'SELL_CRYPTO', asset: 'AAA', amount: '1', cost_asset: 'BBB', cost_amount: '20' }))
      .toBe('Cambiaste 1 AAA por 20 BBB en Exchange X.')
  })

  it('traspaso a una wallet propia y retiro a una externa', () => {
    expect(tx({ operation_type: 'WITHDRAW', asset: 'AAA', amount: '10', destination_wallet_name: 'Fría' }))
      .toBe('Moviste 10 AAA de Exchange X a Fría, otra wallet tuya.')
    expect(tx({ operation_type: 'WITHDRAW', asset: 'AAA', amount: '10', destination_wallet_name: 'Wallets externas' }))
      .toContain('no está registrada como tuya')
  })

  it('rendimientos, depósitos, margen y comisiones', () => {
    expect(tx({ operation_type: 'STAKING_REWARD', asset: 'AAA', amount: '1' })).toBe('Recibiste 1 AAA por staking en Exchange X.')
    expect(tx({ operation_type: 'DEPOSIT_FIAT', asset: 'EUR', amount: '500' })).toBe('Depositaste 500,00 € en Exchange X.')
    expect(tx({ operation_type: 'MARGIN_REPAY', asset: 'AAA', amount: '1' })).toBe('Devolviste 1 AAA del préstamo de margen en Exchange X.')
    expect(tx({ operation_type: 'FEE_NETWORK', asset: 'AAA', amount: '0.01' })).toBe('Pagaste una comisión de 0,01 AAA en Exchange X.')
    expect(tx({ operation_type: 'IGNORED' })).toBe('Operación ignorada: no cuenta en el FIFO ni en Fiscal.')
  })

  it('un nombre con HTML se queda en texto: la frase es una cadena, React la escapa', () => {
    expect(tx({ operation_type: 'DEPOSIT_CRYPTO', asset: 'AAA', amount: '1', wallet_name: '<b>W</b>' })).toContain('<b>W</b>')
  })
})

describe('accountLabel (#556)', () => {
  it('no repite la cuenta si coincide con la wallet', () => {
    expect(accountLabel('Bitvavo', 'Bitvavo')).toBeNull()
    expect(accountLabel('Bitvavo', ' bitvavo ')).toBeNull()
    expect(accountLabel('Bitvavo', null)).toBeNull()
  })

  it('la muestra si es distinta', () => {
    expect(accountLabel('Binance', 'Spot')).toBe('Spot')
  })
})
