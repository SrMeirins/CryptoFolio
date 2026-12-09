import { describe, expect, it } from 'vitest'
import type { Figure, OperationFigures } from './operationFigures'
import { operationSummary } from './operationSummary'

// Cifra protagonista y cifras de la cabecera (#556).
const plain = (t: string) => t.replace(/\u00a0/g, ' ')
const fig = (key: Figure['key'], value: string | null, o: Partial<Figure> = {}): Figure => ({ key, label: key, value, tip: 't', ...o })
const model = (o: Partial<OperationFigures>): OperationFigures => ({
  kind: 'ninguno', relation: null,
  figures: [fig('importe', '1 AAA'), fig('coste', null, { note: 'No aplica' }), fig('resultado', null, { note: 'No aplica' }), fig('comision', null)],
  ...o,
})

describe('operationSummary (#556)', () => {
  it('venta: el resultado es la cifra protagonista, con su signo y su relación como ayuda', () => {
    const m = operationSummary(model({ kind: 'transmision', relation: 'Resultado = a - b',
      figures: [fig('importe', '5 AAA'), fig('coste', '341,70 €'), fig('resultado', '+406,80 €', { tone: 'positive' }), fig('comision', '1,50 €')] }))
    expect(m.verdict).toMatchObject({ eyebrow: 'Ganancia patrimonial', value: '+406,80 €', tone: 'positive', icon: 'gain', help: 'Resultado = a - b' })
    expect(m.tiles.map(t => t.key)).toEqual(['coste', 'comision'])
  })

  it('una pérdida se rotula como tal', () => {
    const m = operationSummary(model({ kind: 'transmision', figures: [fig('resultado', '-10,00 €', { tone: 'negative' })] }))
    expect(m.verdict).toMatchObject({ eyebrow: 'Pérdida patrimonial', tone: 'negative', icon: 'loss' })
  })

  it('traspaso: «Sin efecto fiscal» y el resultado de la comisión en un chip, no en una cifra', () => {
    const m = operationSummary(model({ kind: 'traspaso', side: { label: 'Comisión de red', value: 0.4 },
      figures: [fig('importe', '2,5 AAA'), fig('coste', '0,80 €'), fig('resultado', '+0,40 €', { tone: 'positive' }), fig('comision', '0,01 AAA')] }))
    expect(m.verdict).toMatchObject({ value: 'Sin efecto fiscal', isText: true, tone: 'neutral' })
    expect(m.verdict.chips.map(c => [plain(c.text), c.tone])).toEqual([['Comisión de red: +0,40 €', 'tax']])
    expect(m.tiles.map(t => t.key)).toEqual(['coste', 'comision'])
  })

  it('compra con comisión en BNB: el coste del lote y el pago de comisión aparte', () => {
    const m = operationSummary(model({ kind: 'lote', side: { label: 'Pago de comisión en BNB', value: 1 },
      figures: [fig('importe', '3 BBB'), fig('coste', '302,50 €'), fig('resultado', '+1,00 €'), fig('comision', '0,005 BNB')] }))
    expect(m.verdict).toMatchObject({ value: '302,50 €', tone: 'info', icon: 'lot' })
    expect(m.verdict.chips.map(c => plain(c.text))).toEqual(['Sin resultado hasta que vendas', 'Pago de comisión en BNB: +1,00 €'])
    expect(m.tiles.map(t => t.key)).toEqual(['comision'])
  })

  it('nunca muestra una cifra «No aplica»', () => {
    const m = operationSummary(model({}))
    expect(m.tiles).toEqual([])
    expect(m.verdict.value).toBe('Sin efecto fiscal')
    // Sin relación entre cifras, la ayuda explica la cifra protagonista.
    expect(m.verdict.help).toContain('no abre ni consume lotes FIFO')
  })

  it('llegada de un traspaso (#681): «Llega de un traspaso» con su chip; si abre lote por déficit, el chip lo dice', () => {
    const llega = operationSummary(model({ kind: 'traspaso', llegada: true }))
    expect(llega.verdict).toMatchObject({ eyebrow: 'Llega de un traspaso', value: 'Sin efecto fiscal' })
    expect(llega.verdict.chips.map(c => c.text)).toEqual(['No abre lotes: los mueve la salida'])
    const lote = operationSummary(model({ kind: 'lote', llegada: true, figures: [fig('importe', '1 AAA'), fig('coste', '60,00 €')] }))
    expect(lote.verdict.chips[0].text).toBe('Lote solo por lo que faltaba en el origen')
    expect(lote.verdict.chips.map(c => c.text)).not.toContain('No abre lotes: los mueve la salida')
  })
})
