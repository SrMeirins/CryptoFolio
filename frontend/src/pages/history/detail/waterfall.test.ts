import { describe, expect, it } from 'vitest'
import { waterfall } from './waterfall'

// Cascada del cálculo fiscal (#556), con importes redondos inventados.

describe('waterfall (#556)', () => {
  it('ganancia: cada resta empieza donde acaba la anterior y el resultado sale de cero', () => {
    const w = waterfall({ transmission: 750, transmissionFees: 1.5, acquisition: 340, acquisitionFees: 1.7, result: 406.8 })
    expect(w.bars.map(b => b.label)).toEqual(['Valor de transmisión', 'Gastos de transmisión', 'Valor de adquisición', 'Gastos de adquisición'])
    expect(w.bars[0]).toMatchObject({ left: 0, width: 100, minus: false })
    for (let i = 1; i < w.bars.length; i++) {
      const prev = w.bars[i - 1]
      const end = i === 1 ? prev.left + prev.width : prev.left
      expect(w.bars[i].left + w.bars[i].width).toBeCloseTo(end)
      expect(w.bars[i].minus).toBe(true)
    }
    expect(w.result.left).toBe(0)
    expect(w.result.width).toBeCloseTo((406.8 / 750) * 100)
  })

  it('pérdida: la escala baja de cero y la barra del resultado acaba en cero', () => {
    const w = waterfall({ transmission: 100, transmissionFees: 0, acquisition: 150, acquisitionFees: 0, result: -50 })
    const zero = w.bars[0].left
    expect(zero).toBeCloseTo((50 / 150) * 100)
    expect(w.result.left).toBe(0)
    expect(w.result.left + w.result.width).toBeCloseTo(zero)
  })

  it('todo a cero no divide entre cero', () => {
    const w = waterfall({ transmission: 0, transmissionFees: 0, acquisition: 0, acquisitionFees: 0, result: 0 })
    expect(w.bars.every(b => Number.isFinite(b.left) && Number.isFinite(b.width))).toBe(true)
  })
})
