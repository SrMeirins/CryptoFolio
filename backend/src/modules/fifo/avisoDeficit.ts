import { db } from '../../db/client';
import type { EfectoDeficit, FifoShortfall } from './constants';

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

/** Déficit de una operación en un activo, sumado (#847): cuánto falta, cuánto sin efecto fiscal y qué se hizo con el resto. */
export interface DeficitActivo { asset: string; missing: number; sinEfecto: number; efecto: EfectoDeficit }

/**
 * Suma por operación y activo los déficits del motor (#847): una devolución de
 * margen anota aparte el principal (sin efecto) y los intereses. El efecto es
 * el de la parte que tributa: `sin_computar` si alguna no se computó,
 * `coste_cero` si todas se computaron con coste 0, y `ninguno` si no hay.
 */
export function agruparDeficits(shortfalls: readonly Pick<FifoShortfall, 'txId' | 'asset' | 'missing' | 'efecto'>[]): (DeficitActivo & { txId: string })[] {
  const porClave = new Map<string, DeficitActivo & { txId: string }>();
  for (const s of shortfalls) {
    const clave = `${s.txId}|${s.asset}`;
    const d = porClave.get(clave) ?? { txId: s.txId, asset: s.asset, missing: 0, sinEfecto: 0, efecto: 'ninguno' as EfectoDeficit };
    d.missing += s.missing;
    const efecto = s.efecto ?? 'ninguno';
    if (efecto === 'ninguno') d.sinEfecto += s.missing;
    else if (efecto === 'sin_computar' || d.efecto === 'ninguno') d.efecto = efecto;
    porClave.set(clave, d);
  }
  return [...porClave.values()];
}

const cantidadTexto = (n: number): string => String(Number(n.toFixed(8))).replace('.', ',');

/**
 * Aviso de una operación con lotes insuficientes (#709) para la pantalla final
 * de «Nueva operación» (#713): cuánto falta y qué se ha hecho con esa parte.
 * Si una parte no tiene efecto fiscal y otra sí (#847), se dice cuánto es cada una.
 */
export function textoDeficitOperacion(d: Pick<DeficitActivo, 'asset' | 'missing' | 'efecto'> & { sinEfecto?: number }): string {
  const sinEfecto = d.sinEfecto ?? 0;
  const mixto = sinEfecto > 0 && d.efecto !== 'ninguno';
  const parte = mixto ? 'El resto' : 'Esa parte';
  const efecto = d.efecto === 'coste_cero' ? ` ${parte} se ha computado con coste 0.`
    : d.efecto === 'sin_computar' ? ` ${parte} no se ha computado: puedes elegir que compute con coste 0 en Ajustes, sección Fiscal.` : '';
  const desglose = mixto ? ` (${cantidadTexto(sinEfecto)} sin efecto en Fiscal)` : '';
  return `Lotes insuficientes: faltan ${cantidadTexto(d.missing)} ${d.asset} en tu historial${desglose}.${efecto} Suele faltar importar operaciones anteriores o de otra wallet.`;
}
