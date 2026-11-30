import { describe, expect, it } from 'vitest'
import css from '../../../index.css?raw'
import { STATS_CATEGORIES } from '../../../api/portfolio'
import { readChartColors } from '../../../utils/chartColors'
import { contrastRatio } from '../../../utils/contrast'
import { categoryColors, toggleCategory, visibleCategories } from './categoryColors'

// Contraste de las series (#555) y comportamiento de la leyenda interactiva.

function theme(selector: RegExp): Record<string, string> {
  const block = css.match(selector)?.[1] ?? ''
  return Object.fromEntries([...block.matchAll(/(--cf-[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]))
}
const TEMAS = {
  oscuro: theme(/:root\[data-theme='dark'\]\s*\{([^}]*)\}/),
  claro: theme(/:root\[data-theme='light'\]\s*\{([^}]*)\}/),
}

describe('colores de categoría (#555)', () => {
  for (const [nombre, vars] of Object.entries(TEMAS)) {
    it(`tema ${nombre}: cada serie tiene al menos 3:1 sobre la tarjeta y son distintas`, () => {
      const colores = categoryColors(readChartColors(v => vars[v] ?? ''))
      for (const cat of STATS_CATEGORIES) {
        expect(contrastRatio(colores[cat], vars['--cf-bg-card']), cat).toBeGreaterThanOrEqual(3)
      }
      expect(new Set(Object.values(colores)).size).toBe(STATS_CATEGORIES.length)
    })
  }
})

describe('leyenda interactiva (#555)', () => {
  it('oculta y vuelve a mostrar una categoría', () => {
    const oculta = toggleCategory(new Set(), 'ventas')
    expect(visibleCategories(oculta)).not.toContain('ventas')
    expect(visibleCategories(toggleCategory(oculta, 'ventas'))).toContain('ventas')
  })

  it('no deja ocultar la última categoría visible', () => {
    let hidden = new Set<(typeof STATS_CATEGORIES)[number]>()
    for (const c of STATS_CATEGORIES) hidden = toggleCategory(hidden, c)
    expect(visibleCategories(hidden)).toEqual(['otros'])
  })
})
