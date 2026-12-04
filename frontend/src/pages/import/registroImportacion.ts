import type { ProgressEvent, ResumenImportacion } from './types'
import { eventosLog } from './progreso'

// Registro descargable de la importación (#550). Texto plano sin datos sensibles:
// ni importes, ni direcciones, ni hashes, ni nombres de archivo ni activos concretos.
// Lógica pura: se construye en el navegador con lo que ya recibió.

const OCULTO = '***'

/** Quita de una línea lo que no debe salir de la app. */
export function sinDatosSensibles(texto: string, nombresArchivo: readonly string[] = []): string {
  let t = texto
  nombresArchivo.forEach((nombre, i) => {
    if (nombre) t = t.split(nombre).join(`archivo ${i + 1}`)
  })
  return t
    .replace(/(Archivo \d+ de \d+):.*/, '$1')                          // nombre del archivo del lote
    .replace(/«[^»]*»/g, '«archivo»')                                  // nombres citados entre comillas
    .replace(/[^\s«»]+\.(?:csv|xlsx?)\b/gi, 'archivo')                  // cualquier nombre con extensión
    .replace(/\b\d+(?:[.,]\d+)?\s+(?=[A-Z]{2,10}\b)/g, `${OCULTO} `)  // cantidad seguida de un activo
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, OCULTO)                    // correos
    .replace(/\b0x[0-9a-fA-F]{8,}\b/g, OCULTO)                         // direcciones y hashes hexadecimales
    .replace(/\b[A-Za-z0-9]{26,}\b/g, OCULTO)                          // direcciones y hashes largos
    .replace(/[+-]?\d[\d.]*,\d+|[+-]?\d+\.\d+/g, OCULTO)               // importes y cantidades con decimales
    .replace(/(Pre-cargando CoinGecko para:)[^(]*/, `$1 ${OCULTO} `)   // activos de la cartera
    .replace(/[✓✔]/g, 'OK').replace(/[⚠⛔]/g, 'AVISO')                  // símbolos que no admite el texto plano
    .replace(/[\u{1F300}-\u{1FAFF}←-⇿—]/gu, '-')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

const esLineaDeResultado = (m: string) => /^G\/P neto/.test(m)

function nombresDe(resumen?: ResumenImportacion): string[] {
  if (!resumen) return []
  const lote = resumen.archivos?.map(a => a.archivo) ?? []
  return lote.length > 0 ? lote : resumen.archivo ? resumen.archivo.split(', ') : []
}

export function construirRegistro(log: readonly ProgressEvent[], opts: { duracionMs: number; ahora: Date }): string {
  const resumen = [...log].reverse().find(e => e.phase === 'done')?.resumen
  const nombres = nombresDe(resumen)
  const primero = log.find(e => e.t !== undefined)?.t
  const hayError = log.some(e => e.phase === 'error')

  const cab = [
    'Registro de importación de CryptoFolio',
    `Generado: ${opts.ahora.toISOString()}`,
    `Duración: ${Math.round(opts.duracionMs / 1000)} s`,
    `Resultado: ${hayError ? 'con error' : log.some(e => e.phase === 'done') ? 'completada' : 'sin terminar'}`,
    'Sin importes, direcciones, hashes ni nombres de archivo.',
  ]

  const res: string[] = []
  if (resumen) {
    res.push('', 'Resumen')
    for (const [i, a] of (resumen.archivos ?? []).entries()) {
      res.push(`- Archivo ${i + 1} (${a.exchange}): ${a.nuevas} nuevas, ${a.duplicadas} duplicadas`)
    }
    res.push(`- Total: ${resumen.nuevas} nuevas, ${resumen.duplicadas} duplicadas`)
    res.push(`- Precios históricos: ${resumen.precios.obtenidos} de ${resumen.precios.necesarios} obtenidos, ${resumen.precios.sinPrecio.length} sin precio`)
    res.push(`- Avisos del cálculo: ${resumen.avisos.reduce((s, a) => s + a.veces, 0)}`)
  }

  const eventos = eventosLog(log)
    .filter(e => e.phase !== 'done' || !e.resumen)
    .filter(e => !esLineaDeResultado(e.message))
    .map(e => {
      const seg = primero !== undefined && e.t !== undefined ? `+${String(Math.round((e.t - primero) / 1000)).padStart(4, ' ')} s` : '       '
      // El detalle de un error puede traer texto de la base de datos o de una fila: no sale.
      const texto = e.phase === 'error' ? 'La importación se detuvo con un error (detalle omitido)' : sinDatosSensibles(e.message, nombres)
      return `${seg} [${e.phase}] ${texto}`
    })

  return [...cab, ...res, '', 'Eventos', ...eventos, ''].join('\n')
}

/** Descarga el texto como fichero; el nombre lleva solo la fecha. */
export function descargarRegistro(texto: string, ahora = new Date()): void {
  const blob = new Blob([texto], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `registro-importacion-${ahora.toISOString().slice(0, 10)}.txt`
  a.click()
  URL.revokeObjectURL(url)
}
