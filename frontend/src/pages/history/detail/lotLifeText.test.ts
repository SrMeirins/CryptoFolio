import { describe, expect, it } from 'vitest'
import type { LogicalLotUse } from '../../../api/portfolio'
import { feeGroupText, lotLifeTitle, lotSegments, splitLotLines, thisOperationText, usageText, usedPercentText, usedShare, whereText } from './lotLifeText'

// Textos de la vida del lote lógico (#556), con datos sintéticos.
const fee = (o: Partial<LogicalLotUse>): Pick<LogicalLotUse, 'quantity' | 'gain_loss_eur' | 'tx_wallet_name' | 'fiscal_event_type'> => ({
  quantity: 0.1, gain_loss_eur: 0.02, tx_wallet_name: 'Exchange', fiscal_event_type: 'GAIN', ...o,
})

describe('lotLifeTitle (#556)', () => {
  it('fecha de adquisición y operación de origen', () => {
    expect(lotLifeTitle('2025-01-03T10:00:00Z', 'BUY')).toMatch(/^Compra del .*25$/)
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
    expect(t.help).toBe('Las pagó este lote: cada envío entregó unidades para pagar la red. Cada una es una transmisión con su ganancia o pérdida.')
  })

  it('con envíos desde otra wallet, explica el FIFO global', () => {
    const t = feeGroupText([fee({ tx_wallet_name: 'Bitvavo' })], ['Exchange'], 'AAA')!
    expect(t.summary).toBe('1 comisión de red · 0,1 AAA')
    expect(t.help).toContain('La pagó este lote aunque el envío salió de Bitvavo')
    expect(t.help).toContain('FIFO global')
    expect(t.help).toContain('Es una transmisión con su ganancia o pérdida.')
  })
})

describe('comisiones sumadas al coste (#532, #556)', () => {
  it('sin efecto fiscal: sin importe y con su explicación', () => {
    const t = feeGroupText([fee({ fiscal_event_type: 'NONE', gain_loss_eur: 0 })], ['Exchange'], 'AAA')!
    expect(t.result).toBeNull()
    expect(t.help).toContain('Va con «Sumar al coste»: sin efecto fiscal, su coste pasa a lo que llega.')
    expect(t.help).not.toContain('transmisión')
  })

  it('mezcla: dice cuántas tributan y cuántas van al coste', () => {
    const t = feeGroupText([fee({}), fee({ fiscal_event_type: 'NONE', gain_loss_eur: 0 })], ['Exchange'], 'AAA')!
    expect(t.result).toBeCloseTo(0.02, 10)
    expect(t.help).toContain('1 de ellas es una transmisión')
    expect(t.help).toContain('1 va con «Sumar al coste»')
  })
})

describe('splitLotLines (#556): cada operación una sola vez', () => {
  const step = (tx: string, kind: string) => ({ transaction_id: tx, kind })
  it('los pasos y usos de una misma operación van en una línea del recorrido', () => {
    const r = splitLotLines(
      [step('compra', 'origen'), step('t', 'reubicacion'), step('t', 'traspaso')],
      [{ transaction_id: 't', role: 'comision_red' }, { transaction_id: 'venta', role: 'venta' }],
    )
    expect(r.route.map(l => [l.steps.map(s => s.kind), l.uses.length])).toEqual([[['origen'], 0], [['reubicacion', 'traspaso'], 1]])
    expect(r.uses).toEqual([{ transaction_id: 'venta', role: 'venta' }])
  })
})

describe('thisOperationText (#556): chip de la tarjeta', () => {
  const step = (o: object) => ({ transaction_id: 'tx', operation_type: 'WITHDRAW', timestamp: '', kind: 'traspaso' as const, from_wallet: 'A', to_wallet: 'B', quantity: 1.5, ...o })
  const use = (o: object) => ({ transaction_id: 'tx', operation_type: 'WITHDRAW', tx_asset: 'AAA', timestamp: '', tx_wallet_name: 'A', quantity: 0.01,
    gain_loss_eur: 0.4, fiscal_event_type: 'GAIN' as const, role: 'comision_red' as const, destination_name: null, ...o })
  it('traspasa y usa en la misma operación', () => {
    expect(thisOperationText({ route: [step({})], uses: [use({})] }, 'tx')).toBe('Esta operación: traspasa 1,5 y usa 0,01')
  })
  it('lo abre, lo reasigna o no lo toca', () => {
    expect(thisOperationText({ route: [step({ kind: 'origen' })], uses: [] }, 'tx')).toBe('Lo abre esta operación')
    expect(thisOperationText({ route: [step({ kind: 'reubicacion' })], uses: [] }, 'tx')).toBe('Esta operación: reasigna 1,5')
    expect(thisOperationText({ route: [step({})], uses: [] }, 'otra')).toBeNull()
  })
})

describe('lotSegments (#556): tramos de la barra del lote', () => {
  it('usado con y sin efecto fiscal, y lo que queda por wallet con su tono', () => {
    const segs = lotSegments({
      uses: [
        { quantity: 2, fiscal_event_type: 'GAIN' }, { quantity: 0.5, fiscal_event_type: 'NONE' },
      ] as never,
      remaining_by_wallet: [{ wallet_name: 'A', quantity: 1 }, { wallet_name: 'B', quantity: 0.5 }],
    })
    expect(segs.map(s => [s.kind, s.quantity, s.label, s.shade])).toEqual([
      ['tax', 2, 'Usado con efecto fiscal', undefined], ['move', 0.5, 'Usado sin efecto fiscal', undefined],
      ['wallet', 1, 'Sin usar en A', 1], ['wallet', 0.5, 'Sin usar en B', 2],
    ])
  })
})
