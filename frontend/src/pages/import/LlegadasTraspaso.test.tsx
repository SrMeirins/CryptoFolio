import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LlegadasTraspaso } from './LlegadasTraspaso'

describe('LlegadasTraspaso (#693)', () => {
  it('no pinta nada sin llegadas', () => {
    expect(renderToStaticMarkup(<LlegadasTraspaso llegadas={[]} />)).toBe('')
  })

  it('lista cada llegada con su origen y sin pedir coste', () => {
    const html = renderToStaticMarkup(<LlegadasTraspaso llegadas={[
      { txKey: 'h1', timestamp: '2024-02-01T10:20:00Z', asset: 'AAA', amount: 1, origen: 'Wallet A' },
      { txKey: 'h2', timestamp: '2024-02-02T10:20:00Z', asset: 'BBB', amount: 2, origen: null },
    ]} />)
    expect(html).toContain('2 llegadas no necesitan coste')
    expect(html).toContain('llegada de un traspaso desde Wallet A')
    expect(html).not.toContain('desde null')
  })
})
