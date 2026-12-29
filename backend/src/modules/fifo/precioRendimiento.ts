import type { PoolClient } from 'pg';
import type { FifoRunResult } from './constants';
import { OPS_RENTA_ESPECIE } from '../fiscal/clasificacionRentas';

// Precio de los rendimientos (#707). El precio de una renta en especie vive en
// la transacción: Fiscal y las exportaciones lo leen de `price_per_unit`. Si la
// renta llegó sin precio, el motor abre el lote con el de mercado y lo guarda
// en la transacción al terminar, para que la renta declarada y el coste del
// lote salgan del mismo precio. Nunca pisa un precio ya registrado: en un
// rendimiento, 0 es un precio real (airdrop sin valor) y solo NULL es «sin
// precio», el mismo criterio que Fiscal y Pendientes.

// Precios por guardar de cada ejecución, fuera del resultado (que se devuelve tal cual por la API).
// Con lo leído de la operación para valorarla: si cambia durante el recálculo, el precio ya no es suyo (#713).
interface PrecioAnotado { precio: number; tipo: string; activo: string; fecha: Date }
const pendientes = new WeakMap<FifoRunResult, Map<string, PrecioAnotado>>();

const esRendimiento = (operationType: string) => OPS_RENTA_ESPECIE.includes(operationType);

/**
 * Si la operación trae su propio precio. En un rendimiento cuenta cualquiera
 * registrado, también 0; en el resto (depósitos, préstamos) solo uno positivo,
 * como hasta ahora.
 */
export function tienePrecioPropio(tx: { operation_type: string; price_per_unit: number | null }): boolean {
  if (tx.price_per_unit == null) return false;
  return esRendimiento(tx.operation_type) || tx.price_per_unit > 0;
}

/** Si la operación es un rendimiento sin precio propio, anota el precio con el que se valoró. */
export function anotarPrecioRendimiento(
  result: FifoRunResult,
  tx: { id: string; operation_type: string; asset: string; timestamp: Date; price_per_unit: number | null },
  precio: number,
): void {
  if (!esRendimiento(tx.operation_type)) return;
  if (tx.price_per_unit != null) return;
  if (!(precio > 0)) return;
  let mapa = pendientes.get(result);
  if (!mapa) { mapa = new Map(); pendientes.set(result, mapa); }
  mapa.set(tx.id, { precio, tipo: tx.operation_type, activo: tx.asset, fecha: tx.timestamp });
}

/** Guarda en lotes de 500 filas los precios anotados, en la transacción del recálculo. */
export async function guardarPreciosRendimiento(result: FifoRunResult, client: PoolClient): Promise<number> {
  const mapa = pendientes.get(result);
  if (!mapa || mapa.size === 0) return 0;
  const filas = [...mapa];
  const CHUNK = 500;
  // Solo cambia el precio: no altera los emparejamientos ni merece invalidar su
  // caché, y así el recálculo no espera la fila de versión que retienen las
  // escrituras de los usuarios (migración 044).
  await client.query(`SELECT set_config('cryptofolio.sin_version', 'on', true)`);
  let guardados = 0;
  for (let i = 0; i < filas.length; i += CHUNK) {
    const params: unknown[] = [];
    const values = filas.slice(i, i + CHUNK).map(([id, a]) => {
      params.push(id, a.precio, a.tipo, a.activo, a.fecha);
      const n = params.length;
      return `($${n - 4}::uuid, $${n - 3}::numeric, $${n - 2}::operation_type, $${n - 1}::text, $${n}::timestamptz)`;
    });
    // Solo si sigue sin precio y es la operación que se valoró: una edición o una
    // restauración confirmadas durante el recálculo mandan, y si dejan otro activo
    // o fecha sin precio, lo pone el recálculo siguiente (#713). La fecha se compara
    // en milisegundos, que es lo que conserva la leída (Date).
    const r = await client.query(
      `UPDATE transactions t SET price_per_unit = v.precio
       FROM (VALUES ${values.join(', ')}) AS v(id, precio, tipo, activo, fecha)
       WHERE t.id = v.id AND t.price_per_unit IS NULL
         AND t.operation_type = v.tipo AND t.asset = v.activo
         AND date_trunc('milliseconds', t.timestamp) = v.fecha`,
      params,
    );
    guardados += r.rowCount ?? 0;
  }
  await client.query(`SELECT set_config('cryptofolio.sin_version', 'off', true)`);
  return guardados;
}
