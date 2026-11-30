import { STATS_CATEGORIES, type StatsCategory } from '../../../api/portfolio'
import type { ChartColors } from '../../../utils/chartColors'

// Colores de las categorías del gráfico de actividad (#555): sólidos, sin
// transparencias, y todos con al menos 3:1 sobre la tarjeta en ambos temas
// (WCAG 1.4.11, comprobado en categoryColors.test.ts).

export type CategoryColors = Record<StatsCategory, string>

export function categoryColors(c: ChartColors): CategoryColors {
  return {
    compras: c.gain, ventas: c.loss, otras_salidas: c.purple,
    ingresos: c.warn, transferencias: c.info, otros: c.neutral,
  }
}

/** Categorías que se muestran: las que no están ocultas, en su orden. */
export const visibleCategories = (hidden: ReadonlySet<StatsCategory>) => STATS_CATEGORIES.filter(c => !hidden.has(c))

/** Alterna una categoría de la leyenda; la última visible no se oculta (el gráfico no quedaría vacío). */
export function toggleCategory(hidden: ReadonlySet<StatsCategory>, cat: StatsCategory): Set<StatsCategory> {
  const next = new Set(hidden)
  if (next.has(cat)) next.delete(cat)
  else if (visibleCategories(hidden).length > 1) next.add(cat)
  return next
}
