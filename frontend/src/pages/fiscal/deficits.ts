import { formatNumber } from '../../utils/format'

// Aviso de operaciones con lotes insuficientes (#709): textos, aparte del
// componente para que el refresco en caliente siga funcionando.

/** «3 operaciones con lotes insuficientes en el ejercicio», en singular con una. */
export function tituloDeficit(total: number): string {
  return `${formatNumber(total, 0)} ${total === 1 ? 'operación' : 'operaciones'} con lotes insuficientes en el ejercicio`
}

/** Efecto en el resultado: por defecto falta la parte sin lote; con la opción prudente computa entera, con coste 0. */
export function efectoDeficit(total: number, costeCero: number, year: number): string {
  if (costeCero >= total) {
    return `La parte sin lote se ha computado con coste 0, así que el resultado de ${year} puede estar sobrevalorado.`
  }
  return `El resultado de ${year} puede estar infravalorado: ${costeCero > 0
    ? `la parte sin lote solo se ha computado, con coste 0, en ${formatNumber(costeCero, 0)} de ellas`
    : 'la ganancia de la parte sin lote no se ha computado'}.`
}

/** Aviso del diálogo de exportar; null sin déficits. */
export function avisoExportDeficit(total: number, costeCero: number, year: number): string | null {
  return total > 0 ? `${tituloDeficit(total)}. ${efectoDeficit(total, costeCero, year)}` : null
}
