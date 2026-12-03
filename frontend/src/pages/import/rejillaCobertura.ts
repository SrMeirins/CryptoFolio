import type { CoberturaExchange } from './types'
import { avisoReimportar, finEscala } from './coberturaVista'

// Cobertura por meses (#549): una rejilla de años por 12 meses que se lee de un
// vistazo, y un estado resumido por exchange. Lógica pura; fechas «YYYY-MM-DD» UTC.

/** actividad: hay operaciones; cubierto: dentro de lo importado, sin operaciones; falta: hay que importar; nuevo: lo aportan los archivos en revisión; fuera: antes del primer dato o después del último. */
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
      else if (conActividad.has(mes)) estado = nuevos.some(i => solapa(i.desde, i.hasta, mes)) && !antiguos.some(i => solapa(i.desde, i.hasta, mes)) ? 'nuevo' : 'actividad'
      else if (faltas.some(h => solapa(h.desde, h.hasta, mes))) estado = 'falta'
      else estado = 'cubierto'
      celdas.push({ mes, estado })
    }
    filas.push({ anio: a, celdas })
  }
  return filas
}

export type TipoEstado = 'al_dia' | 'faltan' | 'reimportar'
export interface EstadoExchange { tipo: TipoEstado; texto: string; mesesFalta: number }

/** Estado de un vistazo: meses que faltan, si conviene reimportar o al día. */
/** Meses que toca algún hueco o el pendiente sin revisar, aunque el mes tenga operaciones a medias. */
export function mesesPorImportar(c: CoberturaExchange): number {
  const meses = new Set<string>()
  for (const h of [...c.huecos, ...(c.pendiente ? [c.pendiente] : [])]) {
    if (h.revisionId) continue
    let [a, m] = h.desde.slice(0, 7).split('-').map(Number)
    const fin = h.hasta.slice(0, 7)
    for (;;) {
      const clave = `${a}-${String(m).padStart(2, '0')}`
      if (clave > fin) break
      meses.add(clave)
      if (++m > 12) { m = 1; a++ }
    }
  }
  return meses.size
}

export function estadoExchange(c: CoberturaExchange, ahora: Date = new Date()): EstadoExchange {
  const mesesFalta = mesesPorImportar(c)
  if (mesesFalta > 0) return { tipo: 'faltan', texto: `Faltan ${mesesFalta} ${mesesFalta === 1 ? 'mes' : 'meses'}`, mesesFalta }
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
