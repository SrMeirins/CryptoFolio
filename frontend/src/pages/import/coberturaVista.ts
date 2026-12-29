import type { CambioEncaje, CoberturaExchange, CoberturaRetiradas, HuecoCobertura } from './types'
import { formatFiscalDate } from '../../utils/fiscalTable'

// Cobertura temporal (#328): geometría de la barra, marcas de año, intensidad
// mensual y textos. Lógica pura (fechas «YYYY-MM-DD» en UTC).

const DIA = 86_400_000
const ms = (d: string) => Date.parse(`${d}T00:00:00Z`)
/** Anchura mínima visible de un tramo (%), para que un hueco corto no desaparezca. */
const MIN_ANCHO = 0.6

export interface Segmento { left: number; width: number }

/** Posición de [desde, hasta] dentro de [inicio, fin] en porcentaje (fin incluido). */
export function segmento(desde: string, hasta: string, inicio: string, fin: string): Segmento {
  const total = ms(fin) - ms(inicio) + DIA
  const left = Math.max(0, ((ms(desde) - ms(inicio)) / total) * 100)
  const width = Math.max(MIN_ANCHO, ((ms(hasta) - ms(desde) + DIA) / total) * 100)
  return { left: Math.min(left, 100 - MIN_ANCHO), width: Math.min(width, 100 - left) }
}

/** Fin de la escala: hoy si hay pendiente, si no la última transacción. */
export const finEscala = (c: CoberturaExchange) => c.pendiente?.hasta ?? c.hasta

/** Una marca por cada 1 de enero dentro de la escala. */
export function marcasAnio(inicio: string, fin: string): { anio: number; left: number }[] {
  const out: { anio: number; left: number }[] = []
  for (let a = Number(inicio.slice(0, 4)) + 1; a <= Number(fin.slice(0, 4)); a++) {
    out.push({ anio: a, left: segmento(`${a}-01-01`, `${a}-01-01`, inicio, fin).left })
  }
  return out
}


const f = formatFiscalDate
const dias = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`

/** «del 17 jun 2026 al 20 oct 2026» para exportar ese tramo. */
export function rangoExportar(h: HuecoCobertura): string {
  return `del ${f(h.desde)} al ${f(h.hasta)}`
}

/** «17/06/2026 – 20/10/2026», para pegar en el selector de fechas del exchange. */
export function fechasParaCopiar(h: HuecoCobertura): string {
  const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`
  return `${dmy(h.desde)} – ${dmy(h.hasta)}`
}

const NOMBRE = { binance: 'Binance', bitvavo: 'Bitvavo' } as const

/** Cambio de cobertura de un lote, en lenguaje claro. */
export function textoEncaje(c: CambioEncaje): string {
  const ex = NOMBRE[c.exchange]
  switch (c.tipo) {
    case 'primera': return `Primera importación de ${ex}: del ${f(c.desde)} al ${f(c.hasta)}${c.dias > 0 ? `; faltan ${dias(c.dias)} hasta hoy` : ', al día'}.`
    case 'rellena': return `Rellena el hueco de ${ex} del ${f(c.desde)} al ${f(c.hasta)} (${dias(c.dias)}).`
    case 'rellena_parte': return `Rellena en parte el hueco de ${ex} del ${f(c.desde)} al ${f(c.hasta)}; queda algún tramo sin datos.`
    case 'deja_hueco': return `Deja un hueco de ${dias(c.dias)} en ${ex} del ${f(c.desde)} al ${f(c.hasta)}: si operaste entonces, exporta ese tramo.`
    case 'al_dia': return `Pone ${ex} al día hasta el ${f(c.hasta)}.`
    case 'avanza': return `Completa más meses de ${ex}; aún faltan ${dias(c.dias)}, desde el ${f(c.desde)} hasta hoy.`
  }
}

/** Estado de las retiradas complementarias de Binance (#548), en lenguaje claro; null si no hay nada que decir. */
export function textoRetiradas(r: CoberturaRetiradas | null | undefined): { ok: boolean; texto: string } | null {
  if (!r) return null
  const uno = r.retiros === 1
  const retiros = `${r.retiros} ${uno ? 'retiro' : 'retiros'}`
  switch (r.estado) {
    case 'completa': return { ok: true, texto: `Retiradas de Binance importadas: cubren ${uno ? 'tu' : 'tus'} ${retiros}.` }
    case 'parcial': return { ok: false, texto: `Retiradas de Binance incompletas: ${r.sinCubrir} de ${retiros} quedan fuera de los historiales importados.` }
    case 'falta': return { ok: false, texto: `Faltan las retiradas de Binance: sin su historial, ${uno ? 'a tu retiro puede faltarle' : `a tus ${retiros} pueden faltarles`} dirección, red y hash. Impórtalo en este paso.` }
  }
}

/** Meses «YYYY-MM» sin operaciones entre el primero y el último con actividad (#549). */
export function mesesSinActividad(meses: readonly { mes: string }[]): string[] {
  if (meses.length < 2) return []
  const con = new Set(meses.map(m => m.mes))
  const orden = [...con].sort()
  const out: string[] = []
  let [a, m] = orden[0].split('-').map(Number)
  const fin = orden[orden.length - 1]
  for (;;) {
    const clave = `${a}-${String(m).padStart(2, '0')}`
    if (clave > fin) break
    if (!con.has(clave)) out.push(clave)
    if (++m > 12) { m = 1; a++ }
  }
  return out
}

/** «mar 2026» para un mes «2026-03». */
export function etiquetaMes(mes: string): string {
  const [a, m] = mes.split('-').map(Number)
  const corto = new Date(Date.UTC(a, m - 1, 1)).toLocaleDateString('es-ES', { month: 'short', timeZone: 'UTC' }).replace('.', '')
  return `${corto} ${a}`
}

/** Meses «YYYY-MM» en lenguaje claro: «oct, nov y dic 2026»; de cuatro en adelante, «de oct 2026 a mar 2027». */
export function textoRangoMeses(meses: readonly string[]): string {
  if (meses.length === 0) return ''
  if (meses.length > 3) return `de ${etiquetaMes(meses[0])} a ${etiquetaMes(meses[meses.length - 1])}`
  const mismoAnio = meses.every(m => m.slice(0, 4) === meses[0].slice(0, 4))
  const nombres = mismoAnio ? meses.map(m => etiquetaMes(m).split(' ')[0]) : meses.map(etiquetaMes)
  const lista = nombres.length === 1 ? nombres[0] : `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`
  return mismoAnio ? `${lista} ${meses[0].slice(0, 4)}` : lista
}

/** Resumen de meses: «14 meses con actividad, sin ella: mar 2026, abr 2026» (hasta 3; si hay más, solo el recuento). */
export function textoMeses(meses: readonly { mes: string }[]): string {
  const sin = mesesSinActividad(meses)
  const con = `${meses.length} ${meses.length === 1 ? 'mes con actividad' : 'meses con actividad'}`
  if (sin.length === 0) return con
  return sin.length <= 3 ? `${con}, sin ella: ${sin.map(etiquetaMes).join(', ')}` : `${con}, ${sin.length} sin ella`
}

/** Días tras los cuales se aconseja volver a importar (#549). */
export const DIAS_REIMPORTAR = 30

/** Aviso de reimportar si la última importación es antigua; null si es reciente o no consta. */
export function avisoReimportar(ultima: string | null | undefined, ahora: Date = new Date()): string | null {
  if (!ultima) return null
  const dias = Math.floor((ahora.getTime() - Date.parse(ultima)) / DIA)
  if (!(dias >= DIAS_REIMPORTAR)) return null
  return `Hace ${dias} días que no importas: exporta de nuevo para ponerte al día.`
}

/** «Última importación: 3 oct 2026», o null si no consta. */
export function textoUltimaImportacion(ultima: string | null | undefined): string | null {
  return ultima ? `Última importación: ${f(ultima.slice(0, 10))}` : null
}
