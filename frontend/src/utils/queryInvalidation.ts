import type { QueryClient } from '@tanstack/react-query'

// Las queries que cualquier cambio en transacciones (crear/editar/borrar
// una manual, importar un CSV) puede dejar desactualizadas. Antes cada
// página invalidaba su propio subconjunto copiado a mano, con huecos reales:
// History.tsx no invalidaba 'fiscal-summary' (el Dashboard y la página
// Fiscal podían quedarse con datos obsoletos tras borrar una tx desde
// Historial). Las estadísticas del Historial (#376) cuelgan de 'transactions'.
// Las consultas por moneda (#177) se cachean 5 min: también se invalidan aquí
// (el prefijo cubre las dos monedas).
const TRANSACTION_AFFECTED_KEYS = [
  'transactions', 'fifo-lots', 'fiscal-summary', 'eur-flow', 'daily-pnl', 'intraday-pnl', 'pnl-day', 'recent-transactions',
  // Tras cambiar transacciones pueden faltar cierres nuevos (#334).
  'pnl-preparacion',
  // El recuento por wallet bloquea su botón de borrar en Ajustes (#711).
  'wallet-summary',
  // Resumen de Fiscal por ejercicio y su aviso de operaciones sin precio (#706).
  'fiscal-summary-detail', 'fiscal-sin-precio',
  // Operaciones con lotes insuficientes (#709): su aviso en Fiscal y en la campana.
  'fiscal-deficits', 'notifications', 'notifications-all',
  // Precios pendientes de Importación: rendimientos sin precio (#707) y depósitos sin coste.
  'rendimientos-sin-precio', 'pending-deposits',
] as const

// Lo que cambia al recalcular el FIFO sin tocar transacciones (#706): antes los
// dos hooks del recálculo invalidaban 'fiscal-summary', que no es la clave del
// resumen de Fiscal ('fiscal-summary-detail'), y el aviso de operaciones sin
// precio quedaba desactualizado.
const FIFO_RESULT_KEYS = [
  'fifo-lots', 'fiscal-summary', 'fiscal-summary-detail', 'fiscal-sin-precio', 'settings-stats',
  // Operaciones con lotes insuficientes (#709): su aviso en Fiscal y en la campana.
  'fiscal-deficits', 'notifications', 'notifications-all',
  // El aviso de recálculo pendiente (#712).
  'fifo-estado',
  // Desglose del resultado total e ingresos de Portfolio (#527).
  'realized-by-asset', 'income-by-asset',
] as const

/** Invalida las queries que dependen del resultado del FIFO, tras recalcularlo. */
export async function invalidateFifoResultQueries(queryClient: QueryClient): Promise<void> {
  await Promise.all(FIFO_RESULT_KEYS.map(key => queryClient.invalidateQueries({ queryKey: [key] })))
}

/**
 * Invalida las queries afectadas por un cambio en transacciones.
 * `includeImports`: además invalida la lista de importaciones — solo
 * aplica al flujo de importar un CSV, no a crear/editar/borrar una tx manual.
 */
export function invalidateTransactionQueries(queryClient: QueryClient, { includeImports = false } = {}) {
  for (const key of TRANSACTION_AFFECTED_KEYS) {
    queryClient.invalidateQueries({ queryKey: [key] })
  }
  if (includeImports) {
    queryClient.invalidateQueries({ queryKey: ['imports'] })
    // La cobertura temporal se deriva de las importaciones (#328).
    queryClient.invalidateQueries({ queryKey: ['cobertura'] })
  }
}
