import { describe, expect, it } from 'vitest'
import { RANKING_VISIBLE, pctText, visibleRows } from './rankingsLogic'

describe('pctText (#555)', () => {
  it('redondea sobre el total del periodo', () => {
    expect(pctText(1, 3)).toBe('33 %')
    expect(pctText(5, 5)).toBe('100 %')
  })
  it('lo muy pequeño no se muestra como 0', () => {
    expect(pctText(1, 1000)).toBe('< 1 %')
  })
  it('sin total o sin valor da 0 %', () => {
    expect(pctText(3, 0)).toBe('0 %')
    expect(pctText(0, 10)).toBe('0 %')
  })
})

describe('visibleRows (#555)', () => {
  const rows = Array.from({ length: 9 }, (_, i) => i)
  it('recorta a las primeras filas y «Ver más» las enseña todas', () => {
    expect(visibleRows(rows, false)).toHaveLength(RANKING_VISIBLE)
    expect(visibleRows(rows, true)).toHaveLength(9)
  })
})
