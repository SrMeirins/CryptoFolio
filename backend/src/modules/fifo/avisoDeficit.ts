import { db } from '../../db/client';
import type { FifoShortfall } from './constants';

// Aviso persistente de la campana (#709): operaciones que el último recálculo
// procesó con lotes insuficientes. Sale de fifo_shortfalls, que se rehace en
// cada recálculo (también el de un alta manual), con el mismo recuento que el
// Historial: aquí cuentan también los traspasos, porque el hueco de datos es el mismo.

/** Activos que se nombran en el aviso; el resto, en un recuento. */
const MAX_ACTIVOS = 5;

export interface AvisoDeficit { id: string; type: 'warning'; category: string; message: string; count: number; txId: string }

/** Efecto de la parte sin lote en los déficits que tributan: un traspaso o una pérdida no cambian las ganancias. */
export interface EfectosAviso { sinComputar: boolean; costeCero: boolean }

function efectoAviso({ sinComputar, costeCero }: EfectosAviso): string {
  if (sinComputar) {
    return ` y ${costeCero ? 'parte de ' : ''}la ganancia de lo que falta no se ha computado, así que el resultado puede estar infravalorado`;
  }
  return costeCero ? ' y la parte sin lote que tributa se ha computado con coste 0' : '';
}

export function textoDeficit(total: number, activos: readonly string[], efectos: EfectosAviso): string {
  const resto = activos.length - MAX_ACTIVOS;
  const lista = `${activos.slice(0, MAX_ACTIVOS).join(', ')}${resto > 0 ? ` y ${resto} más` : ''}`;
  return `${String(total).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ${total === 1 ? 'operación' : 'operaciones'} con lotes insuficientes (${lista}): `
    + `salió más de lo que hay registrado${efectoAviso(efectos)}. Suele faltar importar operaciones anteriores o de otra wallet.`;
}

export async function avisosDeficit(): Promise<AvisoDeficit[]> {
  const { rows } = await db.query(`
    SELECT COUNT(DISTINCT s.transaction_id)::int AS total,
           array_agg(DISTINCT s.asset ORDER BY s.asset) AS activos,
           COALESCE(bool_or(s.efecto_fiscal = 'sin_computar'), FALSE) AS "sinComputar",
           COALESCE(bool_or(s.efecto_fiscal = 'coste_cero'), FALSE) AS "costeCero",
           (array_agg(t.id ORDER BY t.timestamp, t.id))[1] AS primera
    FROM fifo_shortfalls s JOIN transactions t ON t.id = s.transaction_id`);
  const r = rows[0] as { total: number; activos: string[] | null; primera: string | null } & EfectosAviso;
  if (r.total === 0 || !r.primera) return [];
  return [{ id: 'lotes-insuficientes', type: 'warning', category: 'Fiscal', message: textoDeficit(r.total, r.activos ?? [], r), count: r.total, txId: r.primera }];
}

/**
 * Aviso de una operación con lotes insuficientes (#709) para la pantalla final
 * de «Nueva operación» (#713): cuánto falta y qué se ha hecho con esa parte.
 */
export function textoDeficitOperacion(s: Pick<FifoShortfall, 'asset' | 'missing' | 'efecto'>): string {
  const cantidad = String(Number(s.missing.toFixed(8))).replace('.', ',');
  const efecto = s.efecto === 'coste_cero' ? ' Esa parte se ha computado con coste 0.'
    : s.efecto === 'sin_computar' ? ' Esa parte no se ha computado: puedes elegir que compute con coste 0 en Ajustes, sección Fiscal.' : '';
  return `Lotes insuficientes: faltan ${cantidad} ${s.asset} en tu historial.${efecto} Suele faltar importar operaciones anteriores o de otra wallet.`;
}
