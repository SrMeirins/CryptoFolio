import type { CoberturaExchange } from './types'
import { avisoReimportar, finEscala } from './coberturaVista'

// Cobertura por meses (#549): una rejilla de años por 12 meses que se lee de un
// vistazo, y un estado resumido por exchange. Lógica pura; fechas «YYYY-MM-DD» UTC.

/** actividad: hay operaciones; cubierto: dentro de lo importado, sin operaciones; falta: hay que importar (un hueco o el pendiente sin revisar toca el mes, tenga o no operaciones); nuevo: lo aportan los archivos en revisión; fuera: antes del primer dato o después del último. */
export type EstadoMes = 'actividad' | 'cubierto' | 'falta' | 'nuevo' | 'fuera'

export interface CeldaMes { mes: string; estado: EstadoMes }
export interface FilaAnio { anio: number; celdas: CeldaMes[] }

const solapa = (desde: string, hasta: string, mes: string) => desde <= `${mes}-31` && hasta >= `${mes}-01`

export function rejillaMeses(c: CoberturaExchange): FilaAnio[] {
  const primero = c.desde.slice(0, 7)
  const ultimo = finEscala(c).slice(0, 7)
  const conActividad = new Set(c.meses.filter(m => m.n > 0).map(m => m.mes))
  const nuevos = c.tramos.flatMap(t => t.importaciones.filter(i => i.nuevo))
  const antiguos = c.tramos.flatMap(t => t.importaciones.filter(i => !i.nuevo))
  const faltas = [...c.huecos, ...(c.pendiente ? [c.pendiente] : [])].filter(h => !h.revisionId)
  const filas: FilaAnio[] = []
  for (let a = Number(primero.slice(0, 4)); a <= Number(ultimo.slice(0, 4)); a++) {
    const celdas: CeldaMes[] = []
    for (let m = 1; m <= 12; m++) {
      const mes = `${a}-${String(m).padStart(2, '0')}`
      let estado: EstadoMes
      if (mes < primero || mes > ultimo) estado = 'fuera'
      else if (faltas.some(h => solapa(h.desde, h.hasta, mes))) estado = 'falta'
      else if (conActividad.has(mes)) estado = nuevos.some(i => solapa(i.desde, i.hasta, mes)) && !antiguos.some(i => solapa(i.desde, i.hasta, mes)) ? 'nuevo' : 'actividad'
      else estado = 'cubierto'
      celdas.push({ mes, estado })
    }
    filas.push({ anio: a, celdas })
  }
  return filas
}

/** Meses por importar que cubre un hueco o el pendiente (casillas «falta» de la rejilla que toca). */
export function mesesDeTramo(c: CoberturaExchange, h: { desde: string; hasta: string }): string[] {
  return rejillaMeses(c).flatMap(f => f.celdas).filter(x => x.estado === 'falta' && solapa(h.desde, h.hasta, x.mes)).map(x => x.mes)
}

export type TipoEstado = 'al_dia' | 'faltan' | 'reimportar'
export interface EstadoExchange { tipo: TipoEstado; texto: string; mesesFalta: number }

/** Meses por importar: las casillas «falta» de la rejilla (#726). Una sola definición para la insignia, la rejilla y «Qué falta»: un mes con operaciones también cuenta si un hueco o el pendiente lo toca (p. ej. el mes de la última operación). */
export function mesesPorImportar(c: CoberturaExchange): number {
  return rejillaMeses(c).reduce((n, f) => n + f.celdas.filter(x => x.estado === 'falta').length, 0)
}

/** Estado de un vistazo: meses que faltan, si conviene reimportar o al día. */
export const textoMesesPorImportar = (n: number) => `${n} ${n === 1 ? 'mes' : 'meses'}`

export function estadoExchange(c: CoberturaExchange, ahora: Date = new Date()): EstadoExchange {
  const mesesFalta = mesesPorImportar(c)
  if (mesesFalta > 0) return { tipo: 'faltan', texto: `Faltan ${textoMesesPorImportar(mesesFalta)}`, mesesFalta }
  if (avisoReimportar(c.ultimaImportacion, ahora)) return { tipo: 'reimportar', texto: 'Reimportar', mesesFalta }
  return { tipo: 'al_dia', texto: 'Al día', mesesFalta }
}

export const NOMBRE_ESTADO: Record<EstadoMes, string> = {
  actividad: 'con operaciones',
  cubierto: 'cubierto, sin operaciones',
  falta: 'falta importar',
  nuevo: 'nuevo en este archivo',
  fuera: 'fuera del periodo',
}
