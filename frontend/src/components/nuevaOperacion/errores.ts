import { ApiError } from '../../api/client'

// Mensaje propio cuando falla el guardado de «Nueva operación» (#551): dice si se
// guardó algo y qué hacer, en vez del texto crudo del servidor.

export interface ErrorGuardado {
  titulo: string
  detalle: string
  /** Tiene sentido reintentar sin cambiar nada (fallo del servidor o de conexión). */
  reintentable: boolean
}

/**
 * Sin respuesta del servidor (corte, tiempo agotado) no se sabe si se guardó,
 * y se dice que se mire Historial antes de reintentar (#713): la clave de
 * idempotencia evita el duplicado, pero vive en la memoria del servidor y se
 * pierde si el corte fue un reinicio, así que el mensaje no lo promete.
 */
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
  return { titulo: 'Sin conexión con el servidor', detalle: `No se sabe si se ${editando ? 'guardaron' : 'guardó'} ${que}. Revisa Historial y, si no ${editando ? 'aparecen' : 'aparece'}, puedes reintentarlo.`, reintentable: true }
}
