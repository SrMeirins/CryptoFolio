import { formatFiscalDate } from '../../utils/fiscalTable'
import { formatNumber } from '../../utils/format'

// Textos del paso Revisar (#549): periodo del archivo con fechas legibles y el
// mensaje cuando no hay nada nuevo. Lógica pura.

/** «del 3 nov 2026 al 5 nov 2026», o «del 3 nov 2026» si es un solo día. */
export function periodoArchivo(rango: { from: string; to: string } | null | undefined): string | null {
  if (!rango) return null
  const desde = formatFiscalDate(rango.from.slice(0, 10)), hasta = formatFiscalDate(rango.to.slice(0, 10))
  return desde === hasta ? `El ${desde}` : `Del ${desde} al ${hasta}`
}

/** Mensaje de «Ya está todo importado»: sin «Las 0 transacciones» cuando no hubo repetidas. */
export function textoNadaNuevo(repetidas: number, esLote: boolean, periodo: string | null): string {
  const origen = esLote ? 'estos archivos' : 'este archivo'
  const cuando = periodo ? ` (${periodo.charAt(0).toLowerCase()}${periodo.slice(1)})` : ''
  if (repetidas === 0) return `No hay operaciones nuevas en ${origen}${cuando}.`
  const n = repetidas === 1 ? 'La operación' : `Las ${formatNumber(repetidas, 0)} operaciones`
  return `${n} de ${origen}${cuando} ya ${repetidas === 1 ? 'estaba' : 'estaban'} en tu historial. No hay nada nuevo que importar.`
}
