import type { ImportRecord } from '../../api/portfolio'

// Historial de importaciones (#549): cifras y avisos de cada fila. Lógica pura.

export interface ResumenImportacion {
  /** Operaciones creadas por el archivo y todavía vigentes. */
  nuevas: number
  /** Filas que no crearon operación: repetidas de otra importación o ignoradas. */
  repetidas: number
  avisos: string[]
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

export function resumenImportacion(imp: ImportRecord): ResumenImportacion {
  const nuevas = parseInt(imp.transaction_count)
  const repetidas = imp.skipped_count
  const avisos: string[] = []
  if (imp.tipo !== 'retiradas' && repetidas > 0) {
    avisos.push(`${plural(repetidas, 'fila omitida', 'filas omitidas')} (repetidas de otra importación o sin operación)`)
  }
  if (imp.tipo !== 'retiradas' && nuevas === 0) avisos.push('Sin operaciones vigentes: se borraron o el archivo ya estaba importado')
  return { nuevas, repetidas, avisos }
}

/** Mensaje del diálogo de deshacer, con los recuentos (#497). */
export function mensajeDeshacer(imp: ImportRecord): string {
  if (imp.tipo === 'retiradas') {
    return `Se quitará el registro de «${imp.filename}». Las direcciones, redes y hashes que ya completó en tus retiros se conservan; la cobertura de retiradas volverá a avisar de que falta.`
  }
  const n = parseInt(imp.transaction_count)
  return `Se borrarán las ${plural(n, 'operación', 'operaciones')} de «${imp.filename}» y se recalculará el FIFO, con efecto en tus ganancias y pérdidas. No se puede deshacer.`
}

export function etiquetaDeshacer(imp: ImportRecord): string {
  if (imp.tipo === 'retiradas') return 'Quitar registro'
  const n = parseInt(imp.transaction_count)
  return `Deshacer y borrar ${plural(n, 'operación', 'operaciones')}`
}
