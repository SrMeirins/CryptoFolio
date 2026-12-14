import { ApiError } from '../../api/client'

// Mensaje propio cuando falla el guardado de «Nueva operación» (#551): dice si se
// guardó algo y qué hacer, en vez del texto crudo del servidor.

export interface ErrorGuardado {
  titulo: string
  detalle: string
  /** Tiene sentido reintentar sin cambiar nada (fallo del servidor o de conexión). */
  reintentable: boolean
}

export function errorGuardado(e: unknown, editando: boolean): ErrorGuardado {
  const que = editando ? 'los cambios' : 'la operación'
  const noGuardado = editando ? 'No se han guardado los cambios' : 'No se ha guardado la operación'
  if (e instanceof ApiError && e.status === 404) {
    return { titulo: noGuardado, detalle: 'La operación ya no existe: puede que se borrara desde otra pestaña.', reintentable: false }
  }
  if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
    return { titulo: noGuardado, detalle: `${e.message.replace(/\.?$/, '.')} Vuelve atrás, corrígelo y guarda de nuevo.`, reintentable: false }
  }
  if (e instanceof ApiError) {
    return { titulo: noGuardado, detalle: 'El servidor tuvo un problema. No se ha guardado nada: puedes reintentarlo.', reintentable: true }
  }
  // Sin respuesta no se sabe si se guardó: no se ofrece «Reintentar», que podría duplicarla.
  return { titulo: 'Sin conexión con el servidor', detalle: `No se sabe si se ${editando ? 'guardaron' : 'guardó'} ${que}. Revisa Historial antes de volver a guardar${editando ? '' : ' para no duplicarla'}.`, reintentable: false }
}

/**
 * Aviso flotante tras guardar (#703): solo si el FIFO no se pudo recalcular. Los
 * avisos de la operación guardada (#704) van en la pantalla final, no aquí.
 */
export function avisoTrasGuardar(r: { fifoError?: string }, editando: boolean): { titulo: string; detalle: string } | null {
  if (!r.fifoError) return null
  return { titulo: editando ? 'Operación actualizada' : 'Operación guardada', detalle: 'Guardada, pero no se pudieron recalcular los lotes. Hazlo en Ajustes, Datos, Mantenimiento.' }
}

/** Avisos de la operación guardada (#704) para la pantalla final; ninguno si el recálculo falló. */
export function avisosDeGuardado(r: { fifoError?: string; avisos?: string[] }): string[] {
  return r.fifoError ? [] : r.avisos ?? []
}
