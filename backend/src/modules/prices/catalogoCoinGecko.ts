import { z } from 'zod';
import { coinGeckoBaseUrl, enqueueCoinGeckoCall, pedirUnaVez } from './coingeckoClient';

// Búsqueda de activos en el catálogo de CoinGecko desde «Nueva operación» (#677).
// Solo se consulta por una acción explícita (nunca por tecla), con tiempo máximo,
// un límite propio por minuto y una caché corta en memoria. Buscar no escribe
// nada en la base de datos: el activo elegido se registra al guardar la operación.

/** Texto de búsqueda: letras, cifras, espacio y . _ - (hasta 40). */
export const consultaCatalogoSchema = z.string().trim()
  .min(1, 'Escribe qué buscar').max(40, 'La búsqueda no puede superar 40 caracteres')
  .regex(/^[\p{L}\p{N} ._-]+$/u, 'La búsqueda solo admite letras, cifras, espacios y . _ -');

/** Identificador de CoinGecko: minúsculas, cifras y guiones (como en asset_metadata). */
export const idCoinGeckoSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/, 'identificador de CoinGecko no válido');

/** Activo elegido en el catálogo, que acompaña a la operación al guardarla. */
export const activoCatalogoSchema = z.object({
  id: idCoinGeckoSchema,
  name: z.string().trim().min(1).max(100),
});

export interface ActivoCatalogo {
  id: string
  symbol: string
  name: string
  /** Puesto por capitalización; null si CoinGecko no lo da. */
  rank: number | null
}

const respuestaSchema = z.object({
  coins: z.array(z.object({
    id: z.string(),
    symbol: z.string(),
    name: z.string(),
    market_cap_rank: z.number().nullable().optional(),
  })),
});

export const LIMITE_RESULTADOS = 20;
export const MAX_BUSQUEDAS_MINUTO = 10;
const CACHE_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;
/** Tiempo máximo de la búsqueda, cola incluida (COINGECKO_CATALOGO_TIMEOUT_MS lo cambia en los tests). */
export const TIEMPO_MAX_MS = 8_000;
const tiempoMax = (): number => Number(process.env.COINGECKO_CATALOGO_TIMEOUT_MS) || TIEMPO_MAX_MS;

const cache = new Map<string, { hasta: number; resultado: ActivoCatalogo[] }>();
// Cupos separados (#551): agotar el del precio del día no bloquea la búsqueda, ni al revés.
const marcas: number[] = [];
const marcasPrecio: number[] = [];

export class DemasiadasBusquedas extends Error {
  constructor(readonly esperaSeg: number) { super('Demasiadas búsquedas en el catálogo'); }
}
export class CatalogoNoDisponible extends Error {}

/** Vacía la caché y el límite (tests). */
export function reiniciarCatalogo(): void {
  cache.clear();
  preciosCache.clear();
  marcas.length = 0;
  marcasPrecio.length = 0;
}

function conTiempoMax<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  const tope = new Promise<never>((_, rechazar) => { t = setTimeout(() => rechazar(new Error('tiempo agotado')), ms); });
  return Promise.race([p, tope]).finally(() => clearTimeout(t));
}

/**
 * Busca `consulta` en CoinGecko y devuelve hasta 20 activos (los de mayor
 * capitalización primero). Lanza DemasiadasBusquedas si se supera el límite
 * por minuto y CatalogoNoDisponible si el proveedor falla o tarda.
 */
export async function buscarEnCatalogo(consulta: string, ahora = Date.now()): Promise<ActivoCatalogo[]> {
  const clave = consulta.toLowerCase();
  const enCache = cache.get(clave);
  if (enCache && enCache.hasta > ahora) return enCache.resultado;

  while (marcas.length > 0 && ahora - marcas[0] >= 60_000) marcas.shift();
  if (marcas.length >= MAX_BUSQUEDAS_MINUTO) throw new DemasiadasBusquedas(Math.ceil((60_000 - (ahora - marcas[0])) / 1000));
  marcas.push(ahora);

  let datos: z.infer<typeof respuestaSchema>;
  try {
    const url = `${coinGeckoBaseUrl()}/search?query=${encodeURIComponent(consulta)}`;
    const crudo = await conTiempoMax(enqueueCoinGeckoCall(() => pedirUnaVez(url), { prioritaria: true }), tiempoMax());
    datos = respuestaSchema.parse(crudo);
  } catch (e) {
    throw new CatalogoNoDisponible(e instanceof Error ? e.message : String(e));
  }

  const resultado = datos.coins
    .filter(c => idCoinGeckoSchema.safeParse(c.id).success && /^[A-Za-z0-9]{1,20}$/.test(c.symbol))
    .map(c => ({ id: c.id, symbol: c.symbol.toUpperCase(), name: c.name.slice(0, 100), rank: c.market_cap_rank ?? null }))
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))
    .slice(0, LIMITE_RESULTADOS);

  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(clave, { hasta: ahora + CACHE_MS, resultado });
  return resultado;
}

/** El símbolo ya está en la app con otro activo de CoinGecko (#677): guardar mezclaría dos monedas. */
export class ActivoEnConflicto extends Error {
  constructor(readonly symbol: string) { super(`El símbolo ${symbol} ya está en tu lista con otro activo de CoinGecko`); }
}

export type ActivoCatalogoElegido = z.infer<typeof activoCatalogoSchema>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/**
 * Al guardar una operación con un activo elegido en el catálogo, dentro de la
 * misma transacción SQL que la operación: lo registra en asset_metadata con su
 * identificador de CoinGecko. Si el símbolo ya existe sin identificador, lo
 * completa con el elegido (si no, el precio saldría de otra moneda del mismo
 * símbolo); con otro identificador, lanza ActivoEnConflicto. El mapa en memoria
 * se actualiza aparte, tras confirmar la transacción (recordarCoinGeckoId), solo si
 * devuelve true: el id elegido es el que queda en la base de datos.
 */
export async function registrarActivoDelCatalogo(q: Queryable, symbol: string, activo: ActivoCatalogoElegido): Promise<boolean> {
  const simbolo = symbol.toUpperCase();
  const { rows } = await q.query('SELECT coingecko_id FROM asset_metadata WHERE symbol = $1 FOR UPDATE', [simbolo]);
  if (rows.length > 0) {
    const id = rows[0].coingecko_id as string | null;
    if (id && id !== activo.id) throw new ActivoEnConflicto(simbolo);
    if (!id) await q.query('UPDATE asset_metadata SET coingecko_id = $2 WHERE symbol = $1', [simbolo, activo.id]);
    return true;
  }
  // Otra alta simultánea del mismo símbolo gana: no se insertó y el id elegido no consta.
  const { rows: insertadas } = await q.query(
    `INSERT INTO asset_metadata (symbol, name, coingecko_id, price_source, auto_detected, last_price_check)
     VALUES ($1, $2, $3, 'coingecko', FALSE, NOW())
     ON CONFLICT (symbol) DO NOTHING RETURNING symbol`,
    [simbolo, activo.name, activo.id],
  );
  return insertadas.length > 0;
}

const historicoSchema = z.object({
  market_data: z.object({ current_price: z.object({ eur: z.number().optional() }).partial() }).optional(),
});

/**
 * Precio en EUR de un activo del catálogo en un día (#677), para la vista previa
 * de un activo que la app aún no conoce. No escribe en la caché de precios.
 * Null si no hay precio o el proveedor falla.
 */
const preciosCache = new Map<string, { hasta: number; precio: number | null }>();

export async function precioDelCatalogo(id: string, dia: string, ahora = Date.now()): Promise<number | null> {
  // Caché corta y límite por minuto propios: una consulta por activo y día.
  const clave = `${id}|${dia}`;
  const enCache = preciosCache.get(clave);
  if (enCache && enCache.hasta > ahora) return enCache.precio;
  while (marcasPrecio.length > 0 && ahora - marcasPrecio[0] >= 60_000) marcasPrecio.shift();
  if (marcasPrecio.length >= MAX_BUSQUEDAS_MINUTO) return null;
  marcasPrecio.push(ahora);
  const [y, m, d] = dia.split('-');
  const url = `${coinGeckoBaseUrl()}/coins/${encodeURIComponent(id)}/history?date=${d}-${m}-${y}&localization=false`;
  try {
    const crudo = await conTiempoMax(enqueueCoinGeckoCall(() => pedirUnaVez(url), { prioritaria: true }), tiempoMax());
    const eur = historicoSchema.parse(crudo).market_data?.current_price?.eur;
    const precio = eur && eur > 0 ? eur : null;
    if (preciosCache.size >= CACHE_MAX) preciosCache.delete(preciosCache.keys().next().value as string);
    preciosCache.set(clave, { hasta: ahora + CACHE_MS, precio });
    return precio;
  } catch {
    return null;
  }
}
