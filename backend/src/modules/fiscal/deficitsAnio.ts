import { db } from '../../db/client';
import type { OperacionSinPrecioAnio } from './sinPrecioAnio';

// Operaciones de un ejercicio con lotes insuficientes que tributan (#709): se
// transmitió más de lo que la app tenía registrado, así que a la ganancia le
// falta esa parte o, con la opción prudente de Ajustes, se computó con coste 0.
// Los traspasos y las pérdidas con déficit no cuentan: no infravaloran el resultado.

/** La operación con los activos a los que les faltan lotes, como en el aviso de sin precio (#706). */
export interface OperacionConDeficit extends OperacionSinPrecioAnio {
  /** Toda la parte sin lote se computó con coste 0. */
  costeCero: boolean;
}

export async function operacionesConDeficitAnio(year: number, tz: string): Promise<OperacionConDeficit[]> {
  const { rows } = await db.query(`
    SELECT t.id, to_char(t.timestamp AT TIME ZONE $2, 'YYYY-MM-DD') AS fecha, t.operation_type,
           array_agg(DISTINCT s.asset ORDER BY s.asset) AS activos,
           bool_and(s.efecto_fiscal = 'coste_cero') AS coste_cero
    FROM fifo_shortfalls s
    JOIN transactions t ON t.id = s.transaction_id
    WHERE s.efecto_fiscal <> 'ninguno'
      AND EXTRACT(YEAR FROM t.timestamp AT TIME ZONE $2) = $1
    GROUP BY t.id, t.timestamp, t.operation_type
    ORDER BY t.timestamp, t.id
  `, [year, tz]);
  return rows.map((r: { id: string; fecha: string; operation_type: string; activos: string[]; coste_cero: boolean }) => ({
    id: r.id, fecha: r.fecha, tipo: r.operation_type, activos: r.activos, costeCero: r.coste_cero,
  }));
}
