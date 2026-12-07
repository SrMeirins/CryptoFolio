import { formatPrice } from '../../utils/format'

// Estado del precio por unidad de «Nueva operación» (#551), con un texto fijo
// para cada caso, en un hueco de altura fija bajo el campo.

export type EstadoPrecio =
  | { tipo: 'pendiente' }
  | { tipo: 'consultando' }
  | { tipo: 'obtenido'; precio: number; fuente: string; fecha: string }
  | { tipo: 'sin_precio' }
  | { tipo: 'a_mano' }

const FUENTES: Record<string, string> = { binance: 'Binance', coingecko: 'CoinGecko', coinpaprika: 'CoinPaprika', okx: 'OKX', fiat: 'tipo de cambio' }

/** Nombre legible de la fuente que anota el backend. */
export function nombreFuente(fuente: string | null | undefined): string {
  if (!fuente) return 'Binance'
  return FUENTES[fuente.toLowerCase()] ?? fuente
}

/** Día «AAAA-MM-DD» como «3 dic 2026». */
export function diaLegible(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`)
  return Number.isNaN(d.getTime()) ? dia : d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/**
 * Día UTC (AAAA-MM-DD) de un instante: el mismo criterio que el motor y los
 * importadores para el precio del día (#551).
 */
export function diaUtc(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10)
}

/** `activo`: el símbolo, para decir el precio «por BTC». */
export function textoPrecio(e: EstadoPrecio, activo = ''): string {
  switch (e.tipo) {
    case 'consultando': return 'Consultando el precio del día…'
    case 'obtenido': return `Precio del día: ${formatPrice(e.precio)}${activo ? ` por ${activo}` : ''} (${e.fuente}, ${diaLegible(e.fecha)} en UTC)`
    case 'sin_precio': return 'No disponible, introdúcelo'
    case 'a_mano': return 'Introducido a mano'
    default: return 'Sin precio: se calculará al guardar'
  }
}
