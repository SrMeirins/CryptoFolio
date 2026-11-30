import { STATS_CATEGORIES, type StatsCategory } from '../../../api/portfolio'
import { CATEGORY_LABELS } from './statsChart'
import { visibleCategories, type CategoryColors } from './categoryColors'

// Leyenda interactiva del gráfico de actividad (#555): cada categoría es un
// botón que la muestra u oculta. La última visible queda fija para que el
// gráfico no se vacíe.

export function ActivityLegend({ colors, hidden, onToggle }: {
  colors: CategoryColors
  hidden: ReadonlySet<StatsCategory>
  onToggle: (cat: StatsCategory) => void
}) {
  const last = visibleCategories(hidden).length === 1
  return (
    <div role="group" aria-label="Categorías del gráfico" className="flex flex-wrap items-center gap-1.5 mt-3">
      {STATS_CATEGORIES.map(cat => {
        const shown = !hidden.has(cat)
        return (
          <button key={cat} type="button" aria-pressed={shown} disabled={shown && last} aria-label={shown && last ? `${CATEGORY_LABELS[cat]} (la última visible no se puede ocultar)` : undefined} onClick={() => onToggle(cat)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed ${
              shown ? 'border-border text-fg hover:bg-overlay/5' : 'border-border/60 text-fg-muted line-through hover:bg-overlay/5'}`}>
            <span aria-hidden="true" className="w-2.5 h-2.5 rounded-sm border"
              style={{ borderColor: colors[cat], backgroundColor: shown ? colors[cat] : 'transparent' }} />
            {CATEGORY_LABELS[cat]}
          </button>
        )
      })}
    </div>
  )
}
