// Ejercicios declarados (#311). Lógica pura: qué cifras de la Renta han
// cambiado desde que se declaró y la obligación del Modelo 721 con la regla
// del incremento de 20.000 € respecto a la última presentación.

export interface CifrasRenta {
  ganancias: number;
  perdidas: number;
  neto: number;
  rendimientos: number;
  /** Operaciones: una transacción y un activo (#718). */
  operaciones: number;
  /** Cobros de rendimientos (#718); las declaraciones anteriores no lo guardan. */
  numRendimientos: number;
  base: number;
  cuota: number;
}

export const CAMPOS_RENTA: ReadonlyArray<keyof CifrasRenta> = ['ganancias', 'perdidas', 'neto', 'rendimientos', 'operaciones', 'numRendimientos', 'base', 'cuota'];

export interface Cambio { campo: keyof CifrasRenta; declarado: number; actual: number }

/** Cifras que difieren (más de un céntimo; el nº de operaciones, en cualquier unidad). */
export function compararCifras(declaradas: Partial<CifrasRenta>, actuales: CifrasRenta): Cambio[] {
  // Una declaración anterior a #718 sumaba lotes y cobros bajo «operaciones»: sin
  // `numRendimientos` guardado, ninguno de los dos recuentos es comparable.
  const antigua = declaradas.numRendimientos === undefined;
  return CAMPOS_RENTA.flatMap(campo => {
    if (antigua && (campo === 'operaciones' || campo === 'numRendimientos')) return [];
    const d = Number(declaradas[campo] ?? 0);
    const a = actuales[campo];
    const tol = campo === 'operaciones' || campo === 'numRendimientos' ? 0.5 : 0.01;
    return Math.abs(a - d) > tol ? [{ campo, declarado: d, actual: a }] : [];
  });
}

/** Incremento a partir del cual hay que volver a presentar el 721. */
export const INCREMENTO_721 = 20_000;

export interface Presentacion721 {
  ejercicio: number;
  valor: number;
  /** Monedas declaradas por entidad (#545), para la regla de extinción; no en presentaciones anteriores. */
  posiciones?: { clave: string; entidad: string; asset: string; unidades: number; valorEur: number }[];
}

