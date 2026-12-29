import { queryOptions } from '@tanstack/react-query'
import { portfolioApi, type DailyPnlResponse } from '../api/portfolio'
import { localToday } from '../utils/pnlChart'
import type { Currency } from '../utils/format'

// Consultas cuyos importes dependen de la moneda de visualización (#177). La
// moneda va siempre en la segunda posición de la clave: así cada moneda tiene
// su propia caché y useCurrencyQuery puede distinguirlas.

// Tiempo que una respuesta se considera fresca: al volver a una moneda ya
// cargada se muestra al instante sin pedirla otra vez.
const CURRENCY_STALE_MS = 5 * 60_000

export const eurFlowQuery = (currency: Currency) => queryOptions({
  queryKey: ['eur-flow', currency],
  queryFn: () => portfolioApi.getEurFlow(currency),
  staleTime: CURRENCY_STALE_MS,
})

/**
 * Mezcla una respuesta incremental con la serie que ya había (#739): los días
 * anteriores a `since` se conservan y los demás, con todas las cifras de la
 * respuesta, los sustituyen. Sin la misma serie o sin días previos, la
 * respuesta tal cual.
 */
export function mezclarSerie(previa: DailyPnlResponse | undefined, nueva: DailyPnlResponse, since: string): DailyPnlResponse {
  if (!nueva.parcial || !previa || previa.serie !== nueva.serie) return nueva
  return { ...nueva, parcial: undefined, days: [...previa.days.filter(d => d.date < since), ...nueva.days] }
}

/** Días hacia atrás en que un día incompleto sigue pidiéndose en el refresco. */
export const VENTANA_INCOMPLETOS = 31

/**
 * Primer día a pedir en un refresco, o null si hay que pedir la serie entera.
 * Es el más antiguo de: ayer, el último día de la serie previa y cualquier día
 * en vivo de ella (si la pestaña estuvo oculta o el equipo suspendido más de un
 * día, el último día guardado tiene cifras intradía que hay que cerrar), y el
 * primer día incompleto de los últimos VENTANA_INCOMPLETOS días. Mientras el
 * servidor descarga cierres (`refreshing`) los días antiguos cambian, así que
 * se pide todo, como antes. Un día incompleto más antiguo que la ventana, sin
 * descarga en curso, no se vuelve a pedir: así no se reenvía casi toda la serie
 * en cada minuto por un día que no tiene cotización.
 */
export function desdeRefresco(previa: DailyPnlResponse, hoy: string): string | null {
  if (previa.refreshing) return null
  const ayer = new Date(Date.parse(`${hoy}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  const limite = new Date(Date.parse(`${hoy}T00:00:00Z`) - VENTANA_INCOMPLETOS * 86_400_000).toISOString().slice(0, 10)
  const candidatos = [ayer]
  const ultimo = previa.days[previa.days.length - 1]
  if (ultimo) candidatos.push(ultimo.date)
  for (const d of previa.days) {
    if (d.live) candidatos.push(d.date)
    else if (!d.complete && d.date >= limite) candidatos.push(d.date)
  }
  return candidatos.reduce((m, d) => (d < m ? d : m))
}

export const dailyPnlQuery = (currency: Currency, from?: string, to?: string) => {
  const queryKey = ['daily-pnl', currency, from ?? 'all', to ?? 'today'] as const
  return queryOptions({
    queryKey,
    // La serie completa se refresca cada minuto: solo se piden los días desde
    // ayer y se mezclan con lo que ya hay (#739). Si cambian los datos, el
    // servidor responde con la serie entera.
    queryFn: async ({ client }) => {
      const previa = from === undefined && to === undefined ? client.getQueryData<DailyPnlResponse>(queryKey) : undefined
      if (!previa?.serie || previa.days.length === 0) return portfolioApi.getDailyPnl(from, to, currency)
      const since = desdeRefresco(previa, localToday())
      if (since === null) return portfolioApi.getDailyPnl(from, to, currency)
      const nueva = await portfolioApi.getDailyPnl(from, to, currency, { since, serie: previa.serie })
      return mezclarSerie(previa, nueva, since)
    },
    staleTime: CURRENCY_STALE_MS,
  })
}

/** Detalle de varios días con una sola petición (#739). */
export const daysDetailQuery = (currency: Currency, dates: readonly string[]) => queryOptions({
  queryKey: ['pnl-day', currency, 'lote', dates.join(',')],
  queryFn: () => portfolioApi.getDaysDetail(dates, currency),
  staleTime: CURRENCY_STALE_MS,
})

export const dayDetailQuery = (currency: Currency, date: string) => queryOptions({
  queryKey: ['pnl-day', currency, date],
  queryFn: () => portfolioApi.getDayDetail(date, currency),
  staleTime: CURRENCY_STALE_MS,
})

// La serie intradía (#215) cambia cada pocos minutos: fresca solo 1 minuto.
export const intradayPnlQuery = (currency: Currency) => queryOptions({
  queryKey: ['intraday-pnl', currency],
  queryFn: () => portfolioApi.getIntradayPnl(currency),
  staleTime: 60_000,
})

