import type { PoolClient } from 'pg';
import type { FifoRunResult } from './constants';
import { OPS_RENTA_ESPECIE } from '../fiscal/clasificacionRentas';

// Precio de los rendimientos (#707). El precio de una renta en especie vive en
// la transacción: Fiscal y las exportaciones lo leen de `price_per_unit`. Si la
// renta llegó sin precio, el motor abre el lote con el de mercado y lo guarda
// en la transacción al terminar, para que la renta declarada y el coste del
// lote salgan del mismo precio. Nunca pisa un precio ya registrado.

// Precios por guardar de cada ejecución, fuera del resultado (que se devuelve tal cual por la API).
const pendientes = new WeakMap<FifoRunResult, Map<string, number>>();

/** Si la operación es un rendimiento sin precio propio, anota el precio con el que se valoró. */
export function anotarPrecioRendimiento(
  result: FifoRunResult, tx: { id: string; operation_type: string; price_per_unit: number | null }, precio: number,
): void {
  if (!OPS_RENTA_ESPECIE.includes(tx.operation_type)) return;
  if (tx.price_per_unit != null && tx.price_per_unit > 0) return;
  if (!(precio > 0)) return;
  let mapa = pendientes.get(result);
  if (!mapa) { mapa = new Map(); pendientes.set(result, mapa); }
  mapa.set(tx.id, precio);
}

/** Guarda en lotes de 500 filas los precios anotados, en la transacción del recálculo. */
export async function guardarPreciosRendimiento(result: FifoRunResult, client: PoolClient): Promise<number> {
  const mapa = pendientes.get(result);
  if (!mapa || mapa.size === 0) return 0;
  const filas = [...mapa];
  const CHUNK = 500;
  let guardados = 0;
  for (let i = 0; i < filas.length; i += CHUNK) {
    const params: unknown[] = [];
    const values = filas.slice(i, i + CHUNK).map(([id, precio]) => {
      params.push(id, precio);
      return `($${params.length - 1}::uuid, $${params.length}::numeric)`;
    });
    // Solo si sigue sin precio: una edición concurrente del autor manda.
    const r = await client.query(
      `UPDATE transactions t SET price_per_unit = v.precio
       FROM (VALUES ${values.join(', ')}) AS v(id, precio)
       WHERE t.id = v.id AND (t.price_per_unit IS NULL OR t.price_per_unit <= 0)`,
      params,
    );
    guardados += r.rowCount ?? 0;
  }
  return guardados;
}
