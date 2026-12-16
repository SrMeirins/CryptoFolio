import type { EstadoRecalculo } from '../../api/portfolio'

export function textoAvance(e: Extract<EstadoRecalculo, { estado: 'en-curso' }>): string {
  if (e.fase === 'precios' || e.total === 0) return 'Buscando precios históricos'
  return `${Math.floor((e.done / e.total) * 100)} % calculado`
}

/** Texto de la región anunciada: en curso y, si se vio pendiente, terminado. */
export function anuncioRecalculo(estado: EstadoRecalculo | undefined, huboPendiente: boolean): string {
  if (estado?.estado === 'en-curso') return 'Recálculo en curso: las cifras no son definitivas.'
  if (estado?.estado === 'ok' && huboPendiente) return 'Recálculo terminado: las cifras ya son definitivas.'
  return ''
}
