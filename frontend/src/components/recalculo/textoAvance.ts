import type { EstadoRecalculo } from '../../api/portfolio'

export function textoAvance(e: Extract<EstadoRecalculo, { estado: 'en-curso' }>): string {
  if (e.fase === 'precios' || e.total === 0) return 'Buscando precios históricos'
  return `${Math.floor((e.done / e.total) * 100)} % calculado`
}
