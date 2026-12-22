import type { QueryClient } from '@tanstack/react-query'
import { portfolioApi } from '../../api/portfolio'

export type ResultadoCambio = { ok: true } | { ok: false; guardado: boolean; error: unknown }

/** Título del fallo: guardar la opción y recalcular son dos pasos, y se dice cuál falló. */
export function tituloFallo(r: { guardado: boolean }, siNoSeGuardo: string): string {
  return r.guardado ? 'Opción guardada, falta recalcular el FIFO' : siNoSeGuardo
}

/**
 * Guarda una opción que cambia las cifras del FIFO y lo recalcula (#532, #709).
 * Si el recálculo falla, la opción ya está guardada y el servidor lo tiene como
 * pendiente: se refrescan igualmente las consultas para que el ajuste enseñe su
 * valor real y aparezca el aviso de recálculo pendiente.
 */
export async function guardarYRecalcular(queryClient: QueryClient, key: string, value: string): Promise<ResultadoCambio> {
  try {
    await portfolioApi.setConfig(key, value)
  } catch (error) {
    return { ok: false, guardado: false, error }
  }
  try {
    await portfolioApi.runFifo()
  } catch (error) {
    await queryClient.invalidateQueries()
    return { ok: false, guardado: true, error }
  }
  // Cambian lotes, ganancias, pérdidas y todo lo que depende de ellos.
  await queryClient.invalidateQueries()
  return { ok: true }
}
