import { useMemo, useState } from 'react'
import { BarChart, Bar, Cell, CartesianGrid, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts'
import type { HistoryStats, StatsCategory } from '../../../api/portfolio'
import { formatMoney, formatNumber, type Currency } from '../../../utils/format'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { useChartColors } from '../../../hooks/useChartColors'
import type { ChartColors } from '../../../utils/chartColors'
import { visibleCategories, type CategoryColors } from './categoryColors'
import { CATEGORY_LABELS, chartRows, periodBreakdown, type ChartMode, type ChartRow } from './statsChart'
import { NotApplicable } from '../../../components/ui'

// Gráfico de actividad del Historial (#376, #413, #555): barras apiladas por
// categoría en colores sólidos con contraste AA, eje vertical y línea base
// visibles, columna resaltada al pasar con ayuda opaca, y botones de periodo
// bajo las barras que filtran la lista por sus fechas. El SVG es decorativo: la
// tabla oculta y los botones dan la misma información con teclado y lector de
// pantalla.

export const CHART_HEIGHT = 230
/** Ancho del eje vertical: los botones de periodo se alinean con él. */
const AXIS_WIDTH = 52

const DIM = 0.35

/** Marca del eje: 1,2 mil / 3,4 M en importes; enteros en recuentos. */
const compact = new Intl.NumberFormat('es-ES', { notation: 'compact', maximumFractionDigits: 1 })

function DetailTooltip({ active, payload, chart, mode, currency, colors, theme, hidden }: {
  active?: boolean; payload?: { payload: ChartRow }[]
  chart: HistoryStats['chart']; mode: ChartMode; currency: Currency; colors: CategoryColors; theme: ChartColors
  hidden: ReadonlySet<StatsCategory>
}) {
  const row = payload?.[0]?.payload
  const bucket = row && chart.buckets.find(b => b.periodo === row.periodo)
  if (!active || !row || !bucket) return null
  const d = periodBreakdown(bucket, mode, currency, hidden)
  return (
    // Fondo sólido (#555): el de la ficha del tema, sin transparencia, para que se lea sobre las barras.
    <div className="rounded-xl border px-3.5 py-3 text-xs min-w-52 shadow-lg"
      style={{ backgroundColor: theme.tooltipBg, borderColor: theme.tooltipBorder }}>
      <p className="font-semibold text-fg capitalize">{row.label}</p>
      <p className="text-fg-muted mb-2 mono">{formatNumber(d.ops, 0)} {d.ops === 1 ? 'operación' : 'operaciones'} · {formatMoney(d.value, currency)}</p>
      {d.items.length === 0 && <NotApplicable>Sin actividad en el periodo.</NotApplicable>}
      <ul className="space-y-1">
        {d.items.map((it, i) => (
          <li key={it.category} className={`flex items-center gap-2 ${i === 0 ? 'text-fg font-semibold' : 'text-fg-muted'}`}>
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: colors[it.category] }} />
            <span className="flex-1">{CATEGORY_LABELS[it.category]}</span>
            <span className="mono">{formatNumber(it.ops, 0)}</span>
            <span className="mono w-20 text-right">{formatMoney(it.value, currency)}</span>
            <span className="mono w-10 text-right text-fg-muted">{Math.round(it.share * 100)} %</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Alternativa en texto del gráfico (#351), oculta: envuelta para que ningún navegador pinte su leyenda (#413). */
function ChartTable({ rows, caption, format, categories }: { rows: ChartRow[]; caption: string; format: (v: number) => string; categories: readonly StatsCategory[] }) {
  return (
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr><th scope="col">Periodo</th>{categories.map(c => <th key={c} scope="col">{CATEGORY_LABELS[c]}</th>)}<th scope="col">Total</th></tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.periodo}>
              <th scope="row">{r.label}</th>
              {categories.map(c => <td key={c}>{format(r[c])}</td>)}
              <td>{format(r.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function ActivityChart({ chart, mode, currency, colors, hidden, selected, onSelect }: {
  chart: HistoryStats['chart']
  mode: ChartMode
  currency: Currency
  colors: CategoryColors
  /** Categorías ocultas con la leyenda. */
  hidden: ReadonlySet<StatsCategory>
  /** Periodo que coincide con el filtro de fechas, si lo hay. */
  selected: string | null
  /** Pulsar un periodo: filtra por sus fechas; el ya elegido, lo quita (null). */
  onSelect: (periodo: string | null) => void
}) {
  const reduceMotion = useReducedMotion()
  const theme = useChartColors()
  const [hover, setHover] = useState<number | null>(null)
  const rows = useMemo(() => chartRows(chart, mode, currency, hidden), [chart, mode, currency, hidden])
  const categories = visibleCategories(hidden)
  const maxTotal = Math.max(...rows.map(r => r.total), 1)
  const format = (v: number) => (mode === 'ops' ? formatNumber(v, 0) : formatMoney(v, currency))
  const unit = chart.granularity === 'year' ? 'año' : 'mes'
  const selectedIndex = rows.findIndex(r => r.periodo === selected)
  // Con el ratón encima manda el foco; si no, el periodo filtrado.
  const focus = hover ?? (selectedIndex >= 0 ? selectedIndex : null)
  const pick = (i: number) => onSelect(rows[i].periodo === selected ? null : rows[i].periodo)

  return (
    <div>
      <ChartTable rows={rows} format={format} categories={categories}
        caption={`${mode === 'ops' ? 'Operaciones' : `Valor en ${currency}`} por ${unit} y categoría`} />
      <div aria-hidden="true">
        <ResponsiveContainer width="100%" height={CHART_HEIGHT}>
          <BarChart data={rows} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="22%"
            onMouseMove={s => setHover(s?.activeTooltipIndex == null ? null : Number(s.activeTooltipIndex))}
            onMouseLeave={() => setHover(null)}
            onClick={s => { if (s?.activeTooltipIndex != null) pick(Number(s.activeTooltipIndex)) }}
            style={{ cursor: 'pointer' }}>
            <CartesianGrid vertical={false} stroke={theme.gridStrong} strokeDasharray="3 3" />
            <XAxis dataKey="periodo" tick={false} tickLine={false} height={1} axisLine={{ stroke: theme.neutral }} />
            <YAxis width={AXIS_WIDTH} domain={[0, maxTotal * 1.1]} tickLine={false} axisLine={false} tickCount={5} allowDecimals={false}
              tickFormatter={(v: number) => (mode === 'ops' ? formatNumber(v, 0) : compact.format(v))}
              tick={{ fill: 'var(--cf-fg-muted)', fontSize: 11 }} />
            <Tooltip content={<DetailTooltip chart={chart} mode={mode} currency={currency} colors={colors} theme={theme} hidden={hidden} />}
              cursor={{ fill: theme.cursor }} isAnimationActive={false} />
            {categories.map(cat => (
              <Bar key={cat} dataKey={cat} name={CATEGORY_LABELS[cat]} stackId="a" fill={colors[cat]} stroke={theme.tooltipBg} strokeWidth={0.5}
                radius={[3, 3, 0, 0]} maxBarSize={34} isAnimationActive={!reduceMotion} animationDuration={500}>
                {rows.map((r, i) => (
                  <Cell key={r.periodo} fillOpacity={focus === null || focus === i ? 1 : DIM} style={{ transition: 'fill-opacity 0.15s ease-out' }} />
                ))}
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      {/* Un botón por periodo, alineado con su barra: filtra la lista por sus fechas. */}
      <div className="grid mt-1" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))`, marginLeft: AXIS_WIDTH, marginRight: 4 }}>
        {rows.map((r, i) => (
          <button key={r.periodo} type="button" onClick={() => pick(i)} aria-pressed={r.periodo === selected}
            onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)} onBlur={() => setHover(null)}
            aria-label={`${r.periodo === selected ? 'Quitar el filtro de' : 'Filtrar'} ${r.label}: ${format(r.total)}`}
            className={`truncate rounded-md py-1 text-[11px] capitalize transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand ${
              r.periodo === selected ? 'bg-brand/15 text-brand-ink font-semibold' : 'text-fg-muted hover:text-fg'}`}>
            {r.label}
          </button>
        ))}
      </div>
    </div>
  )
}
