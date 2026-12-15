import type { PoolClient } from 'pg';
import type { FifoRunResult } from './constants';
import { fechaLegible } from './comisionMayor';
import { localDate } from '../time/localTime';

// Operaciones valoradas sin precio (#706). Cuando falta el precio de mercado de
// un activo (ninguna fuente lo tiene o falló la red), las funciones de precio
// devuelven null. El motor no se detiene: valora esa parte a 0 €, como antes,
// pero lo anota en `warnings`, en `operacionesSinPrecio` y en la tabla
// fifo_sin_precio, de donde Fiscal y el PDF sacan el aviso con su recuento.

export interface OperacionSinPrecio {
  txId: string;
  asset: string;
  /** Día de la operación en la zona de la app, YYYY-MM-DD (la de Fiscal). */
  fecha: string;
}

/** Aviso interno del motor (`result.warnings`): lleva el id para depurar; el resumen lo traduce. */
export function avisoSinPrecio(o: OperacionSinPrecio): string {
  return `Precio no disponible: ${o.asset} (tx ${o.txId}, ${o.fecha}), valorado a 0 EUR`;
}

/** Lee un aviso del motor; null si no es de precio no disponible. */
export function leerAvisoSinPrecio(texto: string): Omit<OperacionSinPrecio, 'txId'> | null {
  const m = texto.match(/^Precio no disponible: (\S+) \(tx [^,]*, (\d{4}-\d{2}-\d{2})\), valorado a 0 EUR$/);
  return m ? { asset: m[1], fecha: m[2] } : null;
}

/** Texto para quien usa la app, sin identificadores internos. */
export function textoSinPrecio(o: Omit<OperacionSinPrecio, 'txId'>): string {
  return `${o.asset}, ${fechaLegible(o.fecha)}: no hay precio de mercado y se ha valorado a 0 €. ` +
    'Vuelve a calcular cuando haya conexión o indica el precio en la operación.';
}

// Operación y activo ya anotados en cada ejecución, sin recorrer la lista.
const anotadas = new WeakMap<FifoRunResult, Set<string>>();
// Instante de cada anotación: el día se fija al cerrar, con la zona de la app.
const instantes = new WeakMap<OperacionSinPrecio, Date>();

/**
 * Anota que la operación valoró `asset` sin precio (una vez por operación y
 * activo). La fecha provisional es la UTC; `cerrarSinPrecio` la pasa a la zona
 * de la app y escribe los avisos.
 */
export function anotarSinPrecio(result: FifoRunResult, tx: { id: string; timestamp: Date }, asset: string): void {
  let vistas = anotadas.get(result);
  if (!vistas) { vistas = new Set(); anotadas.set(result, vistas); }
  const clave = `${tx.id}|${asset}`;
  if (vistas.has(clave)) return;
  vistas.add(clave);
  const o = { txId: tx.id, asset, fecha: tx.timestamp.toISOString().slice(0, 10) };
  instantes.set(o, tx.timestamp);
  result.operacionesSinPrecio.push(o);
}

/** Al terminar el recálculo: el día de cada operación en la zona de la app y su aviso en `warnings`. */
export function cerrarSinPrecio(result: FifoRunResult, tz: string): void {
  for (const o of result.operacionesSinPrecio) {
    const instante = instantes.get(o);
    if (instante) o.fecha = localDate(tz, instante);
    result.warnings.push(avisoSinPrecio(o));
  }
}

/** El precio, o 0 anotando la operación si no lo hay. */
export function precioOCero(precio: number | null, result: FifoRunResult, tx: { id: string; timestamp: Date }, asset: string): number {
  if (precio !== null && precio > 0) return precio;
  anotarSinPrecio(result, tx, asset);
  return 0;
}

/** Guarda las operaciones sin precio en lotes de 500 filas, en la transacción del recálculo. */
export async function guardarSinPrecio(operaciones: readonly OperacionSinPrecio[], client: PoolClient): Promise<void> {
  const CHUNK = 500;
  for (let i = 0; i < operaciones.length; i += CHUNK) {
    const chunk = operaciones.slice(i, i + CHUNK);
    const params: unknown[] = [];
    const values = chunk.map(o => {
      params.push(o.txId, o.asset);
      return `($${params.length - 1}, $${params.length})`;
    });
    await client.query(
      `INSERT INTO fifo_sin_precio (transaction_id, asset) VALUES ${values.join(', ')} ON CONFLICT DO NOTHING`,
      params,
    );
  }
}
