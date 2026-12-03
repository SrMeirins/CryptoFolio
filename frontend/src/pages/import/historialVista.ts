import type { ImportRecord } from '../../api/portfolio'
import { formatNumber } from '../../utils/format'
import { formatFiscalDate } from '../../utils/fiscalTable'

// Historial de importaciones (#549): cifras, textos y avisos de cada fila. Lógica pura.

export interface ResumenImportacion {
  /** Operaciones creadas por el archivo y todavía vigentes. */
  nuevas: number
  /** Filas que no crearon operación: repetidas de otra importación o ignoradas. */
  repetidas: number
  /** Solo lo que pide atención; las repetidas son lo normal al reimportar y no avisan. */
  avisos: string[]
}

const NOMBRE_EXCHANGE: Record<string, string> = { binance: 'Binance', bitvavo: 'Bitvavo' }
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic']

/** Recuento que llega como texto desde la BD; nunca «NaN» en pantalla. */
const entero = (v: string | number | null | undefined) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }

const plural = (n: number, uno: string, varios: string) => `${formatNumber(n, 0)} ${n === 1 ? uno : varios}`

export const nombreExchange = (ex: string | null | undefined): string | null => (ex ? NOMBRE_EXCHANGE[ex] ?? ex : null)

/** «3 dic 2026», en la zona del navegador (es la fecha en que el usuario importó). */
export function fechaCorta(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : `${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()}`
}

export function resumenImportacion(imp: ImportRecord): ResumenImportacion {
  const nuevas = entero(imp.transaction_count)
  const repetidas = imp.skipped_count
  const avisos: string[] = []
  if (imp.tipo !== 'retiradas' && nuevas === 0) {
    avisos.push(repetidas > 0
      ? 'No aportó operaciones: todas sus filas ya estaban importadas o no eran operaciones.'
      : 'Ya no queda ninguna operación de este archivo en tu historial.')
  }
  return { nuevas, repetidas, avisos }
}

/** Periodo que cubren los datos del archivo: «del 5 ene 2024 al 30 mar 2024». */
export function periodoDatos(imp: ImportRecord): string | null {
  if (!imp.date_from || !imp.date_to) return null
  // Mismo criterio que la revisión (revisionTextos): el día de la fecha guardada, sin pasar por la zona del navegador.
  const desde = formatFiscalDate(imp.date_from.slice(0, 10)), hasta = formatFiscalDate(imp.date_to.slice(0, 10))
  return desde === hasta ? `del ${desde}` : `del ${desde} al ${hasta}`
}

/** Desglose por tipo: «269 compras, 22 ventas y 46 depósitos». */
export function desgloseImportacion(imp: ImportRecord): string | null {
  const partes = ([
    [entero(imp.buy_count), 'compra', 'compras'], [entero(imp.sell_count), 'venta', 'ventas'],
    [entero(imp.withdraw_count), 'retiro', 'retiros'], [entero(imp.deposit_count), 'depósito', 'depósitos'],
  ] as const).filter(([n]) => n > 0).map(([n, uno, varios]) => plural(n, uno, varios))
  if (partes.length === 0) return null
  return partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}`
}

/** Explicación de las repetidas, en el detalle (no es un aviso). */
export function textoRepetidas(imp: ImportRecord): string | null {
  if (imp.tipo === 'retiradas' || imp.skipped_count === 0) return null
  return `${plural(imp.skipped_count, 'fila no creó', 'filas no crearon')} operación: ya estaban en otra importación o no son operaciones.`
}

/** Resumen de la cabecera del historial: «4 archivos importados, 504 operaciones en tu historial». */
export function resumenHistorial(imports: ImportRecord[]): string {
  const total = imports.reduce((s, i) => s + (i.tipo === 'retiradas' ? 0 : entero(i.transaction_count)), 0)
  return `${plural(imports.length, 'archivo importado', 'archivos importados')}, ${plural(total, 'operación', 'operaciones')} en tu historial`
}

/** Mensaje del diálogo de deshacer, con los recuentos (#497). */
export function mensajeDeshacer(imp: ImportRecord): string {
  if (imp.tipo === 'retiradas') {
    return `Se quitará el registro de «${imp.filename}». Las direcciones, redes y hashes que ya completó en tus retiros se conservan; el estado de tus importaciones volverá a avisar de que falta.`
  }
  const n = entero(imp.transaction_count)
  return `Se borrarán las ${plural(n, 'operación', 'operaciones')} de «${imp.filename}» y se recalcularán tus ganancias y pérdidas. Si cambias de idea, tendrás que volver a importar el archivo.`
}

export function etiquetaDeshacer(imp: ImportRecord): string {
  if (imp.tipo === 'retiradas') return 'Quitar registro'
  const n = entero(imp.transaction_count)
  return `Deshacer y borrar ${plural(n, 'operación', 'operaciones')}`
}

/** Aviso tras deshacer (#497): participio con objeto y lo que se borró. */
export function avisoDeshecho(imp: ImportRecord): { titulo: string; texto: string } {
  if (imp.tipo === 'retiradas') return { titulo: 'Registro quitado', texto: `«${imp.filename}» ya no figura en el historial.` }
  return { titulo: 'Importación deshecha', texto: `Se borraron ${plural(entero(imp.transaction_count), 'operación', 'operaciones')} de «${imp.filename}».` }
}
