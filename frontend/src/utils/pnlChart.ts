import { zonedFormat } from './zonedFormat'
import { redondearEur } from './redondeo'
// Serie del gráfico de rentabilidad acumulada del Dashboard (#166).
//
// Métrica por periodo:
// - 24H…1A, YTD y Rango: rentabilidad ponderada en el tiempo (TWR), la de los exchanges:
//   mide cómo rinde cada euro sin que los depósitos distorsionen el %.
// - Todo:  P&L acumulado sobre el máximo capital neto aportado (sin margen).
//   Con un historial largo y aportaciones tardías es la cifra más intuitiva:
//   el TWR se hunde para siempre tras una pérdida total puntual, y dividir por
//   el capital que queda dispara el % tras una retirada grande.

// Periodos comunes a las pestañas P&L y Valor (#215). 24H es intradía (cada
// 15 min); YTD, desde el 1 de enero; Rango, fechas elegidas por el usuario.
export type PnlPeriod = '24H' | '7D' | '30D' | '90D' | '180D' | '1A' | 'YTD' | 'Todo' | 'Rango'

export interface PnlDay {
  date: string
  pnl: number
  cumulativePct: number
  cumulativePeakCapitalPct: number
  complete: boolean
  live: boolean
}

export interface PnlPoint {
  date: string
  pct: number
  pnl: number   // P&L acumulado en EUR hasta ese día
  live: boolean
}

export type PnlMetric = 'twr' | 'peakCapital'

export const METRIC_LABELS: Record<PnlMetric, { short: string; help: string }> = {
  twr: {
    short: 'Rentabilidad ponderada en el tiempo',
    help: 'Encadena la rentabilidad de cada día: mide cómo ha rendido la cartera sin que los depósitos ni las retiradas alteren el porcentaje.',
  },
  peakCapital: {
    short: 'Sobre capital aportado',
    help: 'Ganancia o pérdida acumulada del periodo dividida entre el máximo capital que has llegado a tener aportado en él (lo que había al empezar más depósitos y menos retiradas, sin contar el margen).',
  },
}

/** Día local de hoy en Madrid (YYYY-MM-DD). */
export function localToday(now: Date = new Date()): string {
  return zonedFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/**
 * Métrica del % del titular y de la curva (#353): en todos los periodos, el
 * P&L sobre el máximo capital aportado, que cuadra con los euros. El TWR solo
 * se muestra como dato complementario: con aportaciones a lo largo del tiempo
 * se separa mucho del P&L en euros.
 */
export function metricFor(_period: PnlPeriod): PnlMetric {
  return 'peakCapital'
}

/** Puntos del gráfico con la métrica del periodo y el P&L acumulado en EUR. */
export function buildPnlSeries(days: readonly PnlDay[], period: PnlPeriod): PnlPoint[] {
  const metric = metricFor(period)
  let cumulative = 0
  return days.map(day => {
    cumulative += day.pnl
    return {
      date: day.date,
      pct: metric === 'twr' ? day.cumulativePct : day.cumulativePeakCapitalPct,
      pnl: redondearEur(cumulative),
      live: day.live,
    }
  })
}
