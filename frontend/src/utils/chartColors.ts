// Colores de los gráficos leídos del tema activo (#197): recharts necesita los
// valores concretos (no clases), así que se leen de las variables CSS --cf-chart-*.

// Contraste (#747): los textos de los ejes (axis, axisMuted) cumplen 4,5:1 sobre la
// tarjeta (lo vigila themeContrast.test.ts). Las líneas de la rejilla (grid,
// gridStrong, incluida la referencia del cero) son decorativas (WCAG 1.4.11 no
// las exige): la escala la dan las etiquetas de los ejes y el valor exacto, el
// tooltip y las tablas, así que se mantienen tenues a propósito. La línea del cero
// (EvolucionMensual) no es la única referencia de signo: lo da el color de la barra
// (ganancia o pérdida), la etiqueta «0» del eje y el tooltip.
export const CHART_COLOR_VARS = {
  up: '--cf-chart-up',
  down: '--cf-chart-down',
  gain: '--cf-chart-gain',
  loss: '--cf-chart-loss',
  warn: '--cf-chart-warn',
  neutral: '--cf-chart-neutral',
  neutralSoft: '--cf-chart-neutral-soft',
  axis: '--cf-chart-axis',
  axisMuted: '--cf-chart-axis-muted',
  grid: '--cf-chart-grid',
  gridStrong: '--cf-chart-grid-strong',
  cursor: '--cf-chart-cursor',
  cursorSoft: '--cf-chart-cursor-soft',
  cursorLine: '--cf-chart-cursor-line',
  tooltipBg: '--cf-chart-tooltip-bg',
  tooltipBorder: '--cf-chart-tooltip-border',
  tooltipLabel: '--cf-chart-tooltip-label',
  // Series por categoría (#544): tokens del tema, también con tema claro.
  brand: '--cf-brand-solid',
  info: '--cf-info',
  purple: '--cf-accent-purple',
} as const

export type ChartColors = Record<keyof typeof CHART_COLOR_VARS, string>

// Valores del tema oscuro, por si las variables no están disponibles (p. ej. en tests).
export const DARK_CHART_COLORS: ChartColors = {
  up: '#0ecb81', down: '#f75369', gain: '#0ecb81', loss: '#f75369', warn: '#f59e0b',
  neutral: '#6b7280', neutralSoft: '#4b5563', axis: '#4b5563', axisMuted: '#6b7280',
  grid: 'rgba(255,255,255,0.04)', gridStrong: '#2a2d3e', cursor: 'rgba(255,255,255,0.15)',
  cursorSoft: 'rgba(255,255,255,0.03)', cursorLine: 'rgba(255,255,255,0.1)', tooltipBg: '#0f1117', tooltipBorder: 'rgba(255,255,255,0.08)',
  tooltipLabel: '#9ca3af',
  brand: '#6b4ef5', info: '#4b8cf7', purple: '#8b5cf6',
}

/** Lee cada variable con `get`; si alguna falta o está vacía, usa el valor oscuro. */
export function readChartColors(get: (cssVar: string) => string): ChartColors {
  const out = {} as ChartColors
  for (const [key, cssVar] of Object.entries(CHART_COLOR_VARS) as [keyof ChartColors, string][]) {
    out[key] = get(cssVar).trim() || DARK_CHART_COLORS[key]
  }
  return out
}
