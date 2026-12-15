import { db } from '../../db/client';
import { precioDiaRespaldo } from './respaldo/cascada';
import { getOrDetectPairInfo, loadPairCache, getPairInfo } from './pairDetector';
import {
  getHistoricalPriceEur as getCoinGeckoHistoricalPrice,
  searchAndSaveCoinGeckoId,
} from './coingecko';
import { coinGeckoSearchFailedTransiently } from './coingeckoIds';
import { fetchWithTimeout } from './httpTimeout';
import { dedupeByKey, priceKey } from './priceDedup';
import { PRICE_ALIASES } from './priceAliases';

// Precios históricos (velas diarias de Binance con respaldo en CoinGecko).
// El feed de precios en vivo vive en liveFeed.ts; se reexporta aquí para no
// cambiar los imports existentes.
export {
  startLivePrices, stopLivePrices, onPriceUpdate, offPriceUpdate,
  getLivePrice, getAllLivePrices, refreshLivePrices, refreshPairIndex,
  handleTickerMessage, syncLivePriceSubscriptions, requestLivePriceResync,
  onOpen24Update, offOpen24Update, getAllOpen24Prices, getFeedStatus,
} from './liveFeed';

const REST_BASE = 'https://api.binance.com/api/v3';


function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

// ── REST: precio histórico con retry ante rate-limit ─────────────────────
async function fetchKlinePrice(pair: string, date: Date, retries = 3): Promise<number> {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  const startTime = d.getTime();
  const endTime = startTime + 24 * 60 * 60 * 1000;

  const url = `${REST_BASE}/klines?symbol=${pair}&interval=1d&startTime=${startTime}&endTime=${endTime}&limit=1`;

  for (let attempt = 1; attempt <= retries; attempt++) {
    const res = await fetchWithTimeout(url);

    if (res.status === 429) {
      const retryAfter = parseInt(res.headers.get('retry-after') ?? '0', 10);
      const waitMs = retryAfter > 0 ? retryAfter * 1000 : attempt * 10000;
      await sleep(waitMs);
      continue;
    }

    if (!res.ok) throw new Error(`Binance klines HTTP ${res.status} para ${pair}`);

    const data = await res.json() as unknown[][];
    if (!data || data.length === 0) throw new Error(`Sin datos para ${pair} @ ${date.toISOString()}`);

    return parseFloat(data[0][4] as string);
  }

  throw new Error(`fetchKlinePrice agotó reintentos para ${pair}`);
}

/** Vela de Binance: inicio (ms), máximo y mínimo opcionales, cierre, volumen y volumen en la moneda de cotización. */
export interface Vela { inicio: number; alto?: number; bajo?: number; cierre: number; volumen: number; volumenCotizacion: number }

/**
 * Velas de un par entre dos instantes (#599), para el precio del momento de
 * una operación. Reintenta ante el límite de peticiones (429). Un par sin
 * datos en ese tramo devuelve una lista vacía.
 */
export async function fetchVelas(pair: string, intervalo: '1m' | '1h', desde: number, hasta: number, retries = 3): Promise<Vela[]> {
  const url = `${REST_BASE}/klines?symbol=${pair}&interval=${intervalo}&startTime=${desde}&endTime=${hasta}&limit=100`;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const res = await fetchWithTimeout(url);
    if (res.status === 429) {
      const retryAfter = parseInt(res.headers.get('retry-after') ?? '0', 10);
      await sleep(retryAfter > 0 ? retryAfter * 1000 : attempt * 10000);
      continue;
    }
    if (!res.ok) throw new Error(`Binance klines HTTP ${res.status} para ${pair}`);
    const data = await res.json() as unknown[][];
    return (data ?? []).map(k => ({
      inicio: Number(k[0]),
      alto: parseFloat(k[2] as string),
      bajo: parseFloat(k[3] as string),
      cierre: parseFloat(k[4] as string),
      volumen: parseFloat(k[5] as string),
      volumenCotizacion: parseFloat(k[7] as string),
    }));
  }
  throw new Error(`fetchVelas agotó reintentos para ${pair}`);
}

// In-flight dedup: evita N queries concurrentes para el mismo (symbol, date).
const inFlightPrices = new Map<string, Promise<number | null>>();

// Cache en memoria de pares sin precio conocido (symbol|dateStr = -1 sentinel).
// Cuando Binance+CoinGecko fallan, se persiste -1 en DB Y en este Set para que
// el motor FIFO y reimportaciones no relancen el mismo ciclo de reintentos + 429.
const noPricePairs = new Set<string>();

// Fallos temporales recientes (red caída, bloqueo por región HTTP 451, 5xx…):
// no se persisten como «sin precio» (#267) —volverían 0 para siempre aunque
// vuelva la conexión—, pero se espera un rato antes de reintentar para no
// saturar las fuentes en cada consulta.
const TRANSIENT_RETRY_MS = 5 * 60_000;
const transientMisses = new Map<string, number>();

/**
 * El motivo de un fallo de Binance indica que no hay datos (definitivo), no un
 * problema de red: activo sin par, vela vacía o símbolo inválido (HTTP 400).
 */
export function isDefinitiveNoData(reason: unknown): boolean {
  const msg = reason instanceof Error ? reason.message : String(reason);
  return msg === 'no pair' || msg.startsWith('Sin datos para') || msg.includes('HTTP 400');
}

/**
 * Precio de cierre del día en EUR. null si no hay dato (ninguna fuente lo
 * tiene o falló la red): nunca 0, que se confundiría con un precio real (#706).
 */
export async function getHistoricalPriceEur(symbol: string, date: Date): Promise<number | null> {
  if (symbol === 'EUR') return 1;

  if (PRICE_ALIASES[symbol]) {
    return getHistoricalPriceEur(PRICE_ALIASES[symbol], date);
  }

  const key = priceKey(symbol, date);
  return dedupeByKey(inFlightPrices, key, () => _getHistoricalPriceEur(symbol, date));
}

// Consulta de precio histórico para la API pública (GET /api/prices/historical).
// A diferencia de getHistoricalPriceEur, no tiene efectos secundarios para
// símbolos desconocidos: no los registra en asset_metadata ni persiste el
// sentinela -1 en price_cache (#146). Los activos registrados o con par
// detectado siguen el camino normal, con su caché.
export async function lookupHistoricalPriceEur(symbol: string, date: Date): Promise<number | null> {
  if (symbol === 'EUR' || PRICE_ALIASES[symbol]) return getHistoricalPriceEur(symbol, date);

  const info = await getOrDetectPairInfo(symbol, { persistUnknown: false });
  if (info.priceSource === 'unknown' && !getPairInfo(symbol)) return null;

  return getHistoricalPriceEur(symbol, date);
}

/**
 * Precio de un día con su fuente (#551), para mostrarlo al registrar una
 * operación. Misma consulta sin efectos para símbolos desconocidos que
 * `lookupHistoricalPriceEur`; null si no hay precio (nunca 0). La fuente sale
 * de la caché de precios, donde la anota quien lo obtiene.
 */
export async function lookupHistoricalPrice(symbol: string, date: Date): Promise<{ price: number; source: string; date: string } | null> {
  const price = await lookupHistoricalPriceEur(symbol, date);
  if (price === null) return null;
  const day = date.toISOString().slice(0, 10);
  if (symbol === 'EUR') return { price, source: 'fiat', date: day };
  const row = await db.query('SELECT source FROM price_cache WHERE asset = $1 AND price_date = $2', [PRICE_ALIASES[symbol] ?? symbol, day]);
  return { price, source: (row.rows[0]?.source as string | undefined) ?? 'binance', date: day };
}

async function _getHistoricalPriceEur(symbol: string, date: Date): Promise<number | null> {
  const dateStr = date.toISOString().slice(0, 10);
  const key = `${symbol}|${dateStr}`;

  // Cache en memoria: par ya conocido sin precio en esta sesión — evita DB + API
  if (noPricePairs.has(key)) return null;
  // Fallo temporal reciente: no se reintenta todavía (#267).
  const missAt = transientMisses.get(key);
  if (missAt !== undefined && Date.now() - missAt < TRANSIENT_RETRY_MS) return null;

  // 1. Caché DB (incluye sentinela -1 = sin precio disponible en ninguna fuente)
  const cached = await db.query(
    'SELECT price_eur FROM price_cache WHERE asset = $1 AND price_date = $2',
    [symbol, dateStr]
  );
  if (cached.rows.length > 0) {
    const price = parseFloat(cached.rows[0].price_eur);
    if (price < 0) {
      noPricePairs.add(key); // también en memoria para siguientes requests
      return null;
    }
    return price;
  }

  // 2. Obtener info del par (DB o auto-detectar)
  const info = await getOrDetectPairInfo(symbol);

  if (info.priceSource === 'fiat') {
    if (symbol === 'EUR') return 1;
    const usdtEur = await getHistoricalUsdtEur(date);
    if (usdtEur === null) return null;
    await cachePrice(symbol, usdtEur, dateStr);
    return usdtEur;
  }

  // 3. Lanzar todos los pares de Binance en paralelo (no tienen rate limit propio).
  //    Preferencia EUR > USDT > BTC > ETH: usamos el de mayor prioridad que tenga dato.
  //    inFlightPrices deduplicará llamadas concurrentes al mismo (BTC/ETH, fecha).
  let priceEur: number;

  const [eurR, usdtR, btcR, ethR] = await Promise.allSettled([
    info.binanceEurPair
      ? fetchKlinePrice(info.binanceEurPair, date)
      : Promise.reject(new Error('no pair')),
    info.binanceUsdtPair
      ? Promise.all([fetchKlinePrice(info.binanceUsdtPair, date), getHistoricalUsdtEur(date)])
          .then(([p, u]) => p * conversion(u, 'USDT'))
      : Promise.reject(new Error('no pair')),
    info.binanceBtcPair
      ? Promise.all([fetchKlinePrice(info.binanceBtcPair, date), getHistoricalPriceEur('BTC', date)])
          .then(([p, b]) => p * conversion(b, 'BTC'))
      : Promise.reject(new Error('no pair')),
    info.binanceEthPair
      ? Promise.all([fetchKlinePrice(info.binanceEthPair, date), getHistoricalPriceEur('ETH', date)])
          .then(([p, e]) => p * conversion(e, 'ETH'))
      : Promise.reject(new Error('no pair')),
  ]);

  priceEur =
    (eurR.status  === 'fulfilled' && eurR.value  > 0 ? eurR.value  : 0) ||
    (usdtR.status === 'fulfilled' && usdtR.value > 0 ? usdtR.value : 0) ||
    (btcR.status  === 'fulfilled' && btcR.value  > 0 ? btcR.value  : 0) ||
    (ethR.status  === 'fulfilled' && ethR.value  > 0 ? ethR.value  : 0);

  // Algún par de Binance falló por la red (no por falta de datos): el precio
  // puede existir y no debe darse por perdido (#267).
  let transient = [eurR, usdtR, btcR, ethR].some(r => r.status === 'rejected' && !isDefinitiveNoData(r.reason));
  // Fuente del precio, para registrarla en la caché (#337).
  let fuente = 'binance';

  // 4. Fallback a CoinGecko si Binance no tiene datos históricos
  //    (activos delistados, tokens no nativos de Binance, etc.)
  if (!priceEur) {
    try {
      // Asegurar que tenemos coingecko_id antes de llamar
      await searchAndSaveCoinGeckoId(symbol);
      priceEur = (await getCoinGeckoHistoricalPrice(symbol, date)) ?? 0;
      if (priceEur) fuente = 'coingecko';
      if (!priceEur && coinGeckoSearchFailedTransiently(symbol)) transient = true;
    } catch {
      // Error de red o rate limit de CoinGecko: temporal.
      transient = true;
    }
  }

  // 5. Respaldo (#337): CoinPaprika (último año) y OKX (histórico profundo), por
  //    si Binance y CoinGecko no lo tienen o CoinGecko está en rate limit.
  if (!priceEur) {
    try {
      const r = await precioDiaRespaldo(symbol, dateStr, () => getHistoricalUsdtEur(date));
      if (r) { priceEur = r.precio; fuente = r.fuente; transient = false; }
    } catch {
      transient = true;
    }
  }

  if (!priceEur && transient) {
    console.warn(`[PRICES] Precio de ${symbol} @ ${dateStr} no disponible por un fallo temporal; se reintentará`);
    transientMisses.set(key, Date.now());
    return null;
  }

  if (!priceEur) {
    console.warn(`[PRICES] Sin precio para ${symbol} @ ${dateStr} en ninguna fuente (Binance, CoinGecko, CoinPaprika, OKX)`);
    // Persistir sentinel -1: evita reintentos en el motor FIFO y próximas sesiones.
    // ON CONFLICT DO NOTHING para no pisar un precio real que llegara después.
    noPricePairs.add(key);
    await db.query(
      `INSERT INTO price_cache (asset, price_eur, price_date, source)
       VALUES ($1, -1, $2, 'no_data')
       ON CONFLICT (asset, price_date) DO NOTHING`,
      [symbol, dateStr]
    );
    return null;
  }

  transientMisses.delete(key);
  await cachePrice(symbol, priceEur, dateStr, fuente);
  return priceEur;
}

/**
 * Precio en EUR de la cotización intermedia (USDT, BTC o ETH) de un par. Sin
 * él (#706), el par falla con un error no definitivo: puede ser un fallo de
 * red de esa cotización, y un 0 dejaría guardado el «sin precio» del activo.
 */
function conversion(precio: number | null, cotizacion: string): number {
  if (precio === null || !(precio > 0)) throw new Error(`Sin conversión de ${cotizacion} a EUR`);
  return precio;
}

async function getHistoricalUsdtEur(date: Date): Promise<number | null> {
  const dateStr = date.toISOString().slice(0, 10);
  const cached = await db.query(
    'SELECT price_eur FROM price_cache WHERE asset = $1 AND price_date = $2',
    ['USDT', dateStr]
  );
  if (cached.rows.length > 0) {
    // El centinela -1 («sin precio») no es un tipo de cambio.
    const p = parseFloat(cached.rows[0].price_eur);
    return p > 0 ? p : null;
  }

  const eurUsdtPrice = await fetchKlinePrice('EURUSDT', date);
  if (!(eurUsdtPrice > 0)) return null;
  const usdtEur = 1 / eurUsdtPrice;
  await cachePrice('USDT', usdtEur, dateStr);
  return usdtEur;
}

async function cachePrice(symbol: string, price: number, dateStr: string, source = 'binance'): Promise<void> {
  await db.query(
    `INSERT INTO price_cache (asset, price_eur, price_date, source)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (asset, price_date) DO UPDATE SET price_eur = EXCLUDED.price_eur, source = EXCLUDED.source`,
    [symbol, price, dateStr, source]
  );
}

// ── Precarga paralela ──────────────────────────────────────────────────────
export async function prefetchHistoricalPrices(
  required: Array<{ symbol: string; date: Date }>
): Promise<void> {
  if (required.length === 0) return;

  const unique = new Map<string, Date>();
  for (const { symbol, date } of required) {
    if (symbol === 'EUR') continue;
    const key = `${symbol}|${date.toISOString().slice(0, 10)}`;
    if (!unique.has(key)) unique.set(key, date);
  }

  const toFetch: Array<{ symbol: string; date: Date }> = [];
  for (const [key, date] of unique) {
    const symbol = key.split('|')[0];
    const cached = await db.query(
      'SELECT id FROM price_cache WHERE asset = $1 AND price_date = $2',
      [symbol, date.toISOString().slice(0, 10)]
    );
    if (cached.rows.length === 0) toFetch.push({ symbol, date });
  }

  if (toFetch.length === 0) return;

  // Binance klines: peso 2, límite ~1200/min → máx ~600 llamadas/min (~10/seg).
  // Batches de 5 con 600ms entre lotes = ~8 llamadas/seg, con margen de seguridad.
  const CONCURRENCY = 5;
  const BATCH_DELAY_MS = 600;

  for (let i = 0; i < toFetch.length; i += CONCURRENCY) {
    const batch = toFetch.slice(i, i + CONCURRENCY);
    await Promise.allSettled(
      batch.map(({ symbol, date }) => getHistoricalPriceEur(symbol, date).catch(() => {}))
    );
    if (i + CONCURRENCY < toFetch.length) await sleep(BATCH_DELAY_MS);
  }
}

export async function loadAssetMetadata(): Promise<void> {
  await loadPairCache();
}
