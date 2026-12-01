import { describe, expect, it } from 'vitest'
import { ribbonPaths, ribbonThickness } from './ribbons'

// Cintas del diagrama de flujo FIFO (#556).

const nums = (d: string) => d.match(/-?\d+(\.\d+)?/g)!.map(Number)

describe('ribbonThickness (#556)', () => {
  it('proporcional a la cantidad, con un mínimo visible', () => {
    expect(ribbonThickness(10, 10)).toBe(22)
    expect(ribbonThickness(0.001, 10)).toBe(4)
    expect(ribbonThickness(5, 0)).toBe(4)
  })
})

describe('ribbonPaths (#556)', () => {
  const src = { a: { top: 0, height: 100 }, b: { top: 120, height: 60 } }
  const dst = { x: { top: 0, height: 80 }, y: { top: 100, height: 40 } }

  it('una cinta por enlace, de la tarjeta de origen a la de destino', () => {
    const r = ribbonPaths(src, dst, [{ from: 'a', to: 'x', quantity: 10, fate: 'move' }], 64)
    expect(r).toHaveLength(1)
    expect(r[0].fate).toBe('move')
    expect(r[0].key).toBe('a-x-move')
    const n = nums(r[0].d)
    // Sale centrada en el lote (50 - 22 / 2) y llega a la cabecera del destino (34 - 11).
    expect(n[1]).toBe(39)
    expect(n[7]).toBe(23)
  })

  it('las cintas de un mismo lote se apilan sin solaparse', () => {
    const r = ribbonPaths(src, dst, [
      { from: 'a', to: 'x', quantity: 10, fate: 'move' },
      { from: 'a', to: 'y', quantity: 1, fate: 'tax' },
    ], 64)
    const y1 = nums(r[0].d)[1]
    const y2 = nums(r[1].d)[1]
    expect(y2).toBeGreaterThanOrEqual(y1 + 22)
  })

  it('omite un enlace cuya tarjeta no se ve (lote plegado)', () => {
    const r = ribbonPaths({ ...src, c: { top: 0, height: 0 } }, dst, [
      { from: 'c', to: 'x', quantity: 1, fate: 'tax' },
      { from: 'zz', to: 'x', quantity: 1, fate: 'tax' },
    ], 64)
    expect(r).toEqual([])
  })
})
