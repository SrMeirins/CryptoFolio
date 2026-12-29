import { db } from '../../db/client';
import { getHistoricalPriceEur } from '../prices/binance';
import { getPrecioMomentoEur, type PrecioMomento } from '../prices/momento';
import { PRICE_ALIASES } from '../prices/priceAliases';
import type { Transaction } from './constants';

// Precios del motor FIFO (#737). Todos se obtienen antes de abrir la
// transacción del recálculo: durante ella el motor solo lee de esta tabla en
// memoria, sin peticiones de red ni consultas por otras conexiones del pool.
//
// Qué precios hacen falta lo decide el propio motor: la precarga lo ejecuta en
// seco, en memoria y fuera de la transacción, con una fuente que obtiene cada
// precio la primera vez que se pide (de la caché de la BD, cargada de una vez,
// o del proveedor). Después, dentro de la transacción, el motor pide los mismos
// precios y los encuentra todos. Si los datos cambian entre medias y falta
// alguno, la ejecución lo anota en `faltan` y quien la lanzó la repite tras
// obtenerlos (`conPrecios`).

/** Precios que el motor pide durante un recálculo. */
export interface FuentePrecios {
  /** Precio de cierre del día en EUR; null sin precio. */
  diario(symbol: string, instante: Date): Promise<number | null>;
  /** Precio del momento en EUR (#599) o, sin él, el del día; null sin ninguno. */
  momento(symbol: string, instante: Date): Promise<PrecioMomento | null>;
}

/** Resultado guardado de una consulta: su valor o el error con el que falló (se relanza igual). */
type Entrada<T> = { valor: T } | { error: unknown };

/** Precios ya obtenidos, por activo e instante exacto de la petición. */
export class TablaPrecios {
  readonly diarios = new Map<string, Entrada<number | null>>();
  readonly momentos = new Map<string, Entrada<PrecioMomento | null>>();
  get tamano(): number { return this.diarios.size + this.momentos.size; }
}

const clave = (symbol: string, instante: Date) => `${symbol}|${instante.getTime()}`;
const dia = (instante: Date) => instante.toISOString().slice(0, 10);
const minuto = (instante: Date) => Math.floor(instante.getTime() / 60_000) * 60_000;
const leer = <T>(e: Entrada<T>): T => { if ('error' in e) throw e.error; return e.valor; };

/** Petición que no estaba en la tabla durante la transacción. */
export interface Faltante { tipo: 'diario' | 'momento'; symbol: string; instante: Date }

/**
 * Fuente de la transacción: solo lee de la tabla. Un precio que no está se
 * valora como sin precio y queda en `faltan`, para repetir la ejecución.
 */
export function fuenteDeTabla(tabla: TablaPrecios, faltan: Faltante[]): FuentePrecios {
  return {
    async diario(symbol, instante) {
      if (symbol === 'EUR') return 1;
      const e = tabla.diarios.get(clave(symbol, instante));
      if (e) return leer(e);
      faltan.push({ tipo: 'diario', symbol, instante });
      return null;
    },
    async momento(symbol, instante) {
      if (symbol === 'EUR') return { precio: 1, fuente: '1m' };
      const e = tabla.momentos.get(clave(symbol, instante));
      if (e) return leer(e);
      faltan.push({ tipo: 'momento', symbol, instante });
      return null;
    },
  };
}

/** Caché de la BD leída de una vez para los activos e instantes posibles. */
interface CacheBd { diarios: Map<string, number>; momentos: Map<string, PrecioMomento | null> }

/**
 * Fuente de la precarga: lo que no está en la tabla sale de la caché de la BD
 * o, si tampoco, del proveedor (con red), y se guarda en la tabla.
 */
function fuenteQueRellena(tabla: TablaPrecios, cache: CacheBd): FuentePrecios {
  return {
    async diario(symbol, instante) {
      if (symbol === 'EUR') return 1;
      const k = clave(symbol, instante);
      const e = tabla.diarios.get(k);
      if (e) return leer(e);
      const real = PRICE_ALIASES[symbol] ?? symbol;
      const enCache = real === 'EUR' ? 1 : cache.diarios.get(`${real}|${dia(instante)}`);
      let entrada: Entrada<number | null>;
      if (enCache !== undefined) entrada = { valor: enCache > 0 ? enCache : null };
      else entrada = await getHistoricalPriceEur(symbol, instante).then(valor => ({ valor }), (error: unknown) => ({ error }));
      tabla.diarios.set(k, entrada);
      return leer(entrada);
    },
    async momento(symbol, instante) {
      if (symbol === 'EUR') return { precio: 1, fuente: '1m' };
      const k = clave(symbol, instante);
      const e = tabla.momentos.get(k);
      if (e) return leer(e);
      const real = PRICE_ALIASES[symbol] ?? symbol;
      const enCache = cache.momentos.get(`${real}|${minuto(instante)}`);
      let entrada: Entrada<PrecioMomento | null>;
      if (enCache !== undefined) entrada = { valor: enCache };
      else entrada = await getPrecioMomentoEur(symbol, instante).then(valor => ({ valor }), (error: unknown) => ({ error }));
      tabla.momentos.set(k, entrada);
      return leer(entrada);
    },
  };
}

/** Pares (activo, día) y (activo, minuto) de la caché que interesan, sin repetir. */
class ParesCache {
  readonly diarios = new Map<string, [string, string]>();
  readonly momentos = new Map<string, [string, Date]>();
  anadir(symbol: string, instante: Date): void {
    const a = PRICE_ALIASES[symbol] ?? symbol;
    if (a === 'EUR') return;
    const d = dia(instante);
    const m = minuto(instante);
    this.diarios.set(`${a}|${d}`, [a, d]);
    this.momentos.set(`${a}|${m}`, [a, new Date(m)]);
  }
}

/**
 * Caché de precios de la BD para unos pares: una consulta para los del día y
 * otra para los del momento, con los pares como arrays (`unnest`), en vez de
 * una consulta por par.
 */
async function leerCacheBd(pares: ParesCache): Promise<CacheBd> {
  const cache: CacheBd = { diarios: new Map(), momentos: new Map() };
  if (pares.diarios.size === 0) return cache;
  const pd = [...pares.diarios.values()];
  const filasDia = await db.query<{ asset: string; dia: string; price_eur: string }>(
    `SELECT p.asset, p.price_date AS dia, p.price_eur
     FROM unnest($1::text[], $2::date[]) AS u(asset, dia)
     JOIN price_cache p ON p.asset = u.asset AND p.price_date = u.dia`,
    [pd.map(p => p[0]), pd.map(p => p[1])]);
  for (const r of filasDia.rows) cache.diarios.set(`${r.asset}|${r.dia}`, parseFloat(r.price_eur));
  const pm = [...pares.momentos.values()];
  const filasMomento = await db.query<{ asset: string; momento: Date; price_eur: string; fuente: PrecioMomento['fuente'] }>(
    `SELECT p.asset, p.momento, p.price_eur, p.fuente
     FROM unnest($1::text[], $2::timestamptz[]) AS u(asset, momento)
     JOIN price_momento p ON p.asset = u.asset AND p.momento = u.momento`,
    [pm.map(p => p[0]), pm.map(p => p[1])]);
  for (const r of filasMomento.rows) {
    const precio = parseFloat(r.price_eur);
    cache.momentos.set(`${r.asset}|${r.momento.getTime()}`, precio > 0 ? { precio, fuente: r.fuente } : null);
  }
  return cache;
}

/**
 * Fuente de la primera pasada en seco: lo que no está en la tabla ni en la
 * caché de la BD se anota en `pendientes` y vale null, sin pedirlo todavía.
 */
function fuenteQueAnota(tabla: TablaPrecios, cache: CacheBd, pendientes: Map<string, Faltante>): FuentePrecios {
  return {
    async diario(symbol, instante) {
      if (symbol === 'EUR') return 1;
      const e = tabla.diarios.get(clave(symbol, instante));
      if (e) return leer(e);
      const real = PRICE_ALIASES[symbol] ?? symbol;
      const enCache = real === 'EUR' ? 1 : cache.diarios.get(`${real}|${dia(instante)}`);
      if (enCache !== undefined) return enCache > 0 ? enCache : null;
      pendientes.set(`d|${clave(symbol, instante)}`, { tipo: 'diario', symbol, instante });
      return null;
    },
    async momento(symbol, instante) {
      if (symbol === 'EUR') return { precio: 1, fuente: '1m' };
      const e = tabla.momentos.get(clave(symbol, instante));
      if (e) return leer(e);
      const enCache = cache.momentos.get(`${PRICE_ALIASES[symbol] ?? symbol}|${minuto(instante)}`);
      if (enCache !== undefined) return enCache;
      pendientes.set(`m|${clave(symbol, instante)}`, { tipo: 'momento', symbol, instante });
      return null;
    },
  };
}

/** Peticiones simultáneas al proveedor, como la precarga anterior (lotes de 5). */
export const CONCURRENCIA_PRECIOS = 5;

/** Pide al proveedor, como mucho `CONCURRENCIA_PRECIOS` a la vez, los precios que faltan en la tabla. */
async function pedirEnParalelo(fuente: FuentePrecios, faltan: readonly Faltante[]): Promise<void> {
  let siguiente = 0;
  const trabajador = async () => {
    while (siguiente < faltan.length) {
      const f = faltan[siguiente++];
      // El error queda en la tabla y se relanza en la operación, como antes.
      if (f.tipo === 'diario') await fuente.diario(f.symbol, f.instante).catch(() => undefined);
      else await fuente.momento(f.symbol, f.instante).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCIA_PRECIOS, faltan.length) }, trabajador));
}

/** Pares de la caché de la BD que pueden pedir unas operaciones: sus activos en su instante y USDT del día. */
function paresDe(transactions: readonly Transaction[]): ParesCache {
  const pares = new ParesCache();
  for (const tx of transactions) {
    for (const a of [tx.asset, tx.cost_asset, tx.fee_asset, tx.included_fee_asset, ...(tx.comisiones_enlazadas ?? []).map(c => c.asset)]) {
      if (a) pares.anadir(a, tx.timestamp);
    }
    pares.anadir('USDT', new Date(`${dia(tx.timestamp)}T00:00:00.000Z`));
  }
  return pares;
}

/**
 * Rellena `tabla` con los precios que pide `ejecutar` (el motor en seco) sobre
 * `transactions`, fuera de cualquier transacción. Reutiliza los ya presentes.
 * Una primera pasada solo con la caché de la BD anota lo que falta, que se
 * pide al proveedor en paralelo (con límite); la segunda pide, uno a uno, lo
 * poco que la primera no pudo prever (lo que depende de un precio que faltaba).
 */
export async function precargarPrecios(
  tabla: TablaPrecios, transactions: readonly Transaction[], ejecutar: (fuente: FuentePrecios) => Promise<unknown>,
): Promise<void> {
  const cache = await leerCacheBd(paresDe(transactions));
  const pendientes = new Map<string, Faltante>();
  await ejecutar(fuenteQueAnota(tabla, cache, pendientes));
  const fuente = fuenteQueRellena(tabla, cache);
  await pedirEnParalelo(fuente, [...pendientes.values()]);
  await ejecutar(fuente);
}

/** Obtiene fuera de la transacción, en paralelo y con límite, los precios que faltaron en ella. */
export async function completarPrecios(tabla: TablaPrecios, faltan: readonly Faltante[]): Promise<void> {
  const pares = new ParesCache();
  for (const f of faltan) pares.anadir(f.symbol, f.instante);
  await pedirEnParalelo(fuenteQueRellena(tabla, await leerCacheBd(pares)), faltan);
}
