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

/** Se sabe que los lotes aún no corresponden a los datos: lo exportado no es definitivo (#713). */
export function cifrasProvisionales(estado: EstadoRecalculo | undefined): estado is Exclude<EstadoRecalculo, { estado: 'ok' }> {
  return estado !== undefined && estado.estado !== 'ok'
}

/** Aviso, sin bloquear, al exportar con un recálculo en curso o fallido (#713). */
export function textoProvisional(estado: Exclude<EstadoRecalculo, { estado: 'ok' }>): string {
  return estado.estado === 'en-curso'
    ? 'Hay un recálculo en curso: las cifras del fichero no son definitivas. Vuelve a exportarlo cuando termine.'
    : 'El último recálculo no se completó: las cifras del fichero no son definitivas. Recalcula las cifras y vuelve a exportarlo.'
}
