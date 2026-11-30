import { describe, expect, it } from 'vitest'
import type { LogicalLotUse } from '../../../api/portfolio'
import { feeGroupText, lotLifeTitle, usageText, usedPercentText, usedShare, whereText } from './lotLifeText'

// Textos de la vida del lote lógico (#556), con datos sintéticos.
const fee = (o: Partial<LogicalLotUse>): Pick<LogicalLotUse, 'quantity' | 'gain_loss_eur' | 'tx_wallet_name'> => ({
  quantity: 0.1, gain_loss_eur: 0.02, tx_wallet_name: 'Exchange', ...o,
})

describe('lotLifeTitle (#556)', () => {
  it('fecha de adquisición y operación de origen', () => {
    expect(lotLifeTitle('2025-01-03T10:00:00Z', 'BUY')).toMatch(/^Lote adquirido el .*25 · Compra$/)
    expect(lotLifeTitle('2025-01-03T10:00:00Z', null)).toMatch(/^Lote adquirido el /)
  })
})

describe('uso del lote lógico (#556)', () => {
  it('reparto entre wallets: «98 en B, 2 en A»', () => {
    expect(whereText({ remaining_by_wallet: [{ wallet_name: 'B', quantity: 98 }, { wallet_name: 'A', quantity: 2 }] })).toBe('98 en B, 2 en A')
    expect(whereText({ remaining_by_wallet: [] })).toBeNull()
  })

  it('un traspaso sin consumo fiscal es 0 % usado', () => {
    const lot = { quantity: 100, remaining: 100, used: 0 }
    expect(usedShare(lot)).toBe(0)
    expect(usedPercentText(lot)).toBe('0 % usado')
    expect(usageText(lot)).toBe('Sin usar 100 de 100')
  })

  it('una comisión pequeña es «< 1 % usado»; todo usado, «Usado por completo»', () => {
    expect(usedPercentText({ quantity: 100, used: 0.4 })).toBe('< 1 % usado')
    expect(usageText({ quantity: 100, remaining: 0, used: 100 })).toBe('Usado por completo')
  })
})

describe('feeGroupText (#556)', () => {
  it('sin comisiones de red no hay línea', () => {
    expect(feeGroupText([], ['Exchange'], 'AAA')).toBeNull()
  })

  it('agrupa cantidad y resultado y dice que las pagó la wallet del lote', () => {
    const t = feeGroupText([fee({}), fee({ quantity: 0.3, gain_loss_eur: -0.05 })], ['Exchange'], 'AAA')!
    expect(t.summary).toBe('2 comisiones de red · 0,4 AAA')
    expect(t.result).toBeCloseTo(-0.03, 10)
    expect(t.help).toContain('Las pagó este lote, en Exchange')
  })

  it('con envíos desde otra wallet, explica el FIFO global', () => {
    const t = feeGroupText([fee({ tx_wallet_name: 'Bitvavo' })], ['Exchange'], 'AAA')!
    expect(t.summary).toBe('1 comisión de red · 0,1 AAA')
    expect(t.help).toContain('que estaba en Exchange, aunque el envío salió de Bitvavo')
  })
})
