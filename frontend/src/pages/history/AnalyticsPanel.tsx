import { useState } from 'react'
import { BarChart2, ChevronDown, ChevronUp, X } from 'lucide-react'
import type { HistoryStats, StatsCategory } from '../../api/portfolio'
import type { Currency } from '../../utils/format'
import { useChartColors } from '../../hooks/useChartColors'
import { StatChip, panelSurface } from '../../components/ui'
import { activePeriod, chartPeriodText, periodLongLabel, periodRange, type ChartMode } from './stats/statsChart'
import { categoryColors, toggleCategory } from './stats/categoryColors'
import { ActivityLegend } from './stats/ActivityLegend'
import { readAnalyticsOpen, readChartMode, saveAnalyticsOpen, saveChartMode } from './stats/analyticsPrefs'
import { ActivityChart } from './stats/ActivityChart'
import { Rankings } from './stats/Rankings'

// Analítica de actividad del Historial sobre lo filtrado (#376): gráfico por
// mes o año en número de operaciones o en valor, top activos y comisiones por
// activo. Los conmutadores trabajan con los datos ya cargados. Pulsar un
// periodo filtra la lista por sus fechas (#413).

function ModeToggle({ mode, onChange }: { mode: ChartMode; onChange: (m: ChartMode) => void }) {
  const options: [ChartMode, string][] = [['ops', 'Número'], ['valor', 'Valor']]
  return (
    <div role="group" aria-label="Medida del gráfico" className="inline-flex rounded-lg border border-border p-0.5">
      {options.map(([m, label]) => (
        <button key={m} type="button" aria-pressed={mode === m} onClick={() => onChange(m)}
          className={`px-2.5 py-1 text-xs rounded-md transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand ${
            mode === m ? 'bg-brand/15 text-brand-ink font-semibold' : 'text-fg-muted hover:text-fg'}`}>
          {label}
        </button>
      ))}
    </div>
  )
}

/** «Filtrando: marzo 2026» con su botón Quitar (#555). */
function FilterPill({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-lg border border-brand/40 bg-brand/10 pl-1.5 pr-0.5 py-0.5 text-xs leading-none font-semibold text-fg">
      Filtrando: {label}
      <button type="button" onClick={onClear} aria-label={`Quitar filtro: ${label}`}
        className="inline-flex items-center gap-0.5 rounded-md px-1 py-0.5 text-brand-ink hover:bg-overlay/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
        <X size={11} aria-hidden="true" />Quitar
      </button>
    </span>
  )
}

export function AnalyticsPanel({ stats, currency, dateFrom, dateTo, onAssetClick, onDateRange }: {
  stats: HistoryStats
  currency: Currency
  /** Filtro de fechas actual: el gráfico y los rankings cubren ese rango. */
  dateFrom: string
  dateTo: string
  onAssetClick: (asset: string) => void
  onDateRange: (from: string, to: string) => void
}) {
  const c = useChartColors()
  const [open, setOpen] = useState(readAnalyticsOpen)
  const [mode, setMode] = useState<ChartMode>(readChartMode)
  const datesFiltered = !!(dateFrom || dateTo)
  const period = chartPeriodText(stats.chart, datesFiltered)
  const rankings = stats.rankings_periodo === 'ultimo_anio' ? 'último año' : 'periodo filtrado'
  const colors = categoryColors(c)
  const [hidden, setHidden] = useState<ReadonlySet<StatsCategory>>(new Set())
  const selected = activePeriod(stats.chart, dateFrom, dateTo)

  // Pastilla del filtro (#555): el periodo elegido, o el rango de fechas si no coincide con uno del gráfico.
  const filtro = selected ? periodLongLabel(selected, stats.chart.granularity)
    : datesFiltered ? [dateFrom, dateTo].filter(Boolean).join(' a ') : null

  function toggleOpen() {
    setOpen(o => { saveAnalyticsOpen(!o); return !o })
  }
  function changeMode(m: ChartMode) {
    setMode(m)
    saveChartMode(m)
  }
  function selectPeriod(periodo: string | null) {
    if (!periodo) { onDateRange('', ''); return }
    const r = periodRange(periodo, stats.chart.granularity)
    onDateRange(r.from, r.to)
  }

  return (
    <div className={panelSurface('none', 'overflow-hidden')}>
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-controls={open ? 'historial-analitica' : undefined}
        className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-overlay/2 transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
      >
        <div className="flex flex-wrap items-center gap-2">
          <BarChart2 size={14} aria-hidden="true" className="text-fg-subtle" />
          <span className="text-sm font-medium">Analítica de actividad</span>
          <StatChip>{period}</StatChip>
          <StatChip tone="muted">Top activos</StatChip>
          <StatChip tone="muted">Comisiones</StatChip>
        </div>
        {open ? <ChevronUp size={14} aria-hidden="true" className="text-fg-subtle" /> : <ChevronDown size={14} aria-hidden="true" className="text-fg-subtle" />}
      </button>

      {open && (
        <div id="historial-analitica" className="border-t border-border p-5 space-y-5">
          <div>
            <div className="flex items-center justify-between gap-3 mb-3">
              <p className="flex flex-wrap items-center gap-2 text-[11px] text-fg-muted">
                <span className="uppercase tracking-widest">{mode === 'ops' ? 'Operaciones' : `Valor en ${currency}`} {stats.chart.granularity === 'year' ? 'por año' : 'por mes'}</span>
                {filtro
                  ? <FilterPill label={filtro} onClear={() => selectPeriod(null)} />
                  : <StatChip tone="muted">Pulsa un {stats.chart.granularity === 'year' ? 'año' : 'mes'} para filtrarlo</StatChip>}
              </p>
              <ModeToggle mode={mode} onChange={changeMode} />
            </div>
            <ActivityChart chart={stats.chart} mode={mode} currency={currency} colors={colors} hidden={hidden}
              selected={selected} onSelect={selectPeriod} />
            <ActivityLegend colors={colors} hidden={hidden} onToggle={cat => setHidden(h => toggleCategory(h, cat))} />
          </div>
          <Rankings stats={stats} currency={currency} period={rankings} onAssetClick={onAssetClick} />
        </div>
      )}
    </div>
  )
}
