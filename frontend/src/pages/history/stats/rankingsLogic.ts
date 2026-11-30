import { formatNumber } from '../../../utils/format'

// Lógica de los rankings del Historial (#555): porcentaje de cada fila y
// cuántas filas se ven antes de «Ver más». Funciones puras.

export const RANKING_VISIBLE = 5

/** «12 %» sobre el total del periodo; «< 1 %» si es poco pero no cero; «0 %» sin total. */
export function pctText(value: number, total: number): string {
  if (!(total > 0) || !(value > 0)) return '0 %'
  const p = (value / total) * 100
  return p < 1 ? '< 1 %' : `${formatNumber(Math.round(p), 0)} %`
}

/** Filas visibles: las primeras, o todas si se ha pedido «Ver más». */
export const visibleRows = <T,>(rows: readonly T[], expanded: boolean): T[] =>
  expanded ? [...rows] : rows.slice(0, RANKING_VISIBLE)
