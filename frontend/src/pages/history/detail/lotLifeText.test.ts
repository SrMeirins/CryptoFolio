import { describe, expect, it } from 'vitest'
import type { LotUse } from '../../../api/portfolio'
import { feeGroupText, lotLifeTitle } from './lotLifeText'

// Textos de la vida del lote (#556), con datos sintéticos.
const fee = (o: Partial<LotUse>): LotUse => ({
  transaction_id: 't', operation_type: 'WITHDRAW', timestamp: '2026-01-01T10:00:00Z', quantity: 0.1, gain_loss_eur: 0.02,
  fiscal_event_type: 'GAIN', role: 'comision_red', destination_name: 'Fría', tx_wallet_name: 'Exchange', ...o,
})

describe('lotLifeTitle (#556)', () => {
  it('fecha de adquisición y operación de origen', () => {
    expect(lotLifeTitle('2025-01-03T10:00:00Z', 'BUY')).toMatch(/^Lote adquirido el .*25 · Compra$/)
    expect(lotLifeTitle('2025-01-03T10:00:00Z', null)).toMatch(/^Lote adquirido el /)
  })
})

describe('feeGroupText (#556)', () => {
  it('sin comisiones de red no hay línea', () => {
    expect(feeGroupText([], 'Exchange', 'AAA')).toBeNull()
  })

  it('agrupa cantidad y resultado y dice que las pagó la wallet del lote', () => {
    const t = feeGroupText([fee({}), fee({ transaction_id: 't2', quantity: 0.3, gain_loss_eur: -0.05 })], 'Exchange', 'AAA')!
    expect(t.summary).toBe('2 comisiones de red · 0,4 AAA')
    expect(t.result).toBeCloseTo(-0.03, 10)
    expect(t.help).toContain('Las pagó este lote, en Exchange')
  })

  it('con envíos desde otra wallet, explica el FIFO global', () => {
    const t = feeGroupText([fee({ tx_wallet_name: 'Bitvavo' })], 'Exchange', 'AAA')!
    expect(t.summary).toBe('1 comisión de red · 0,1 AAA')
    expect(t.help).toContain('que estaba en Exchange, aunque el envío salió de Bitvavo')
    expect(t.help).toContain('FIFO global')
  })
})
