import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { LiveDayBase } from '../api/portfolio'
import { usePricesStore } from '../store/pricesStore'
import { liveDayPnl, type LiveDayPnl } from '../utils/livePnl'
import type { Currency } from '../utils/format'

/** Activos cuyo precio usa el cálculo: tenencias, flujos de hoy y USDT (tipo de cambio). */
function activosDeLaBase(base: LiveDayBase | null | undefined): string[] {
  if (!base) return []
  return [...new Set([...Object.keys(base.holdings), ...base.flows.map(f => f.asset), 'USDT'])]
}

/**
 * P&L de hoy (desde las 00:00, hora de Madrid) recalculado con cada precio en
 * vivo (#213). null mientras no haya base del servidor o, en USD, tipo de cambio.
 * Solo se suscribe a los precios de los activos de la base (#740): el tick de
 * un activo que no está en ella no recalcula ni repinta.
 */
export function useLiveDayPnl(base: LiveDayBase | null | undefined, currency: Currency): LiveDayPnl | null {
  const activos = useMemo(() => activosDeLaBase(base), [base])
  const prices = usePricesStore(useShallow(s => {
    const parte: Record<string, number> = {}
    for (const a of activos) if (s.prices[a] !== undefined) parte[a] = s.prices[a]
    return parte
  }))
  return useMemo(() => (base ? liveDayPnl(base, prices, currency) : null), [base, prices, currency])
}
