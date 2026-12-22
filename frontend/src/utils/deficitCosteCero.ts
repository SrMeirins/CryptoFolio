// Opción prudente de las ventas con lotes insuficientes (#709).
// Espejo de DEFICIT_COSTE_CERO_KEY de backend/src/modules/fifo/constants.ts.

export const DEFICIT_COSTE_CERO_KEY = 'fifo_deficit_coste_cero'

/** Solo «true» la activa: por defecto la parte sin lote no computa. */
export const deficitCosteCero = (config: Record<string, string> | undefined): boolean => config?.[DEFICIT_COSTE_CERO_KEY] === 'true'

/** Texto del diálogo de confirmación: qué cambia y qué ejercicios declarados pueden verse afectados. */
export function mensajeCambioDeficit(activar: boolean, ejerciciosDeclarados: readonly number[]): string {
  const que = activar
    ? 'La parte de una venta que no tiene lote contará como ganancia entera, con coste 0. El resultado de los ejercicios con ventas así subirá.'
    : 'La parte de una venta que no tiene lote dejará de computar. El resultado de los ejercicios con ventas así bajará y puede quedar infravalorado.'
  const declarados = ejerciciosDeclarados.length === 0
    ? ''
    : ` Tienes ${ejerciciosDeclarados.length === 1 ? 'declarado el ejercicio' : 'declarados los ejercicios'} ${ejerciciosDeclarados.join(', ')}: sus cifras declaradas se conservan y Fiscal mostrará si las actuales difieren.`
  return `${que} Se recalculará el FIFO.${declarados}`
}
