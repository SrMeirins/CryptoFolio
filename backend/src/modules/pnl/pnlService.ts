import { loadPositionEvents, holdingsAtInstants } from './positions';
import { loadCapitalFlows } from './capitalFlows';
import { computeDailyPnl, valueHoldings, type DayPnl, type DayValuation } from './dailyPnl';
import { costeYNetoEn } from './costeYNeto';
import { asegurarCierresReferencia } from '../prices/referenciasCierres';
import {
  closeInstant, daysBetween, getCachedCloses, localDateOf, prefetchCloseRange,
} from '../prices/closePrices';
import { PRICE_ALIASES } from '../prices/priceAliases';
import { getAllLivePrices } from '../prices/liveFeed';
import type { DisplayCurrency } from '../fiat/displayCurrency';
import { db } from '../../db/client';
import { getAppTimezone } from '../time/appTimezone';
import { redondearEur } from '../../utils/redondeo';

// Orquestación del P&L diario (#165): tenencias al cierre de cada día local
// (Europe/Madrid), precios de cierre en caché, flujos de capital y día en
// curso con precios en vivo. Responde con lo que haya en caché; si faltan
// cierres, marca `refreshing` y los descarga en segundo plano.

export interface PnlResponse {
  currency: DisplayCurrency;
  from: string;
  to: string;
  /** Zona de los días del P&L: la de la aplicación (#389). */
  timezone: string;
  refreshing: boolean;
  totalPnl: number;
  twrPct: number;    // rentabilidad ponderada en el tiempo del rango
  dietzPct: number;  // Dietz modificado del rango
  peakCapitalPct: number; // P&L sobre el máximo capital neto aportado, sin margen (periodo completo)
  days: DayPnl[];
  today: LiveDayBase | null; // base del día en curso si está en el rango (#213)
  /** Activos con todos sus cierres del rango sobre los necesarios (#334). */
  progreso: { listos: number; total: number };
  /**
   * Activos en cartera sin ninguna cotización tras intentar descargarla (#838):
   * se valoran sin precio (0 €, criterio de #706) y el día se da por preparado.
   */
  sinPrecio: string[];
}

/**
 * Base para recalcular el P&L de hoy en el cliente con los precios en vivo
 * (#213): el cliente aplica la misma fórmula que computeDailyPnl con cada
 * tick del WebSocket, en lugar de esperar a la siguiente consulta.
 * Cantidades por activo de precio (alias resueltos; 'EUR' son euros) y
 * precios en EUR que usó el servidor, como respaldo de los que falten.
 */
export interface LiveDayBase {
  date: string;
  previousValue: number;            // valor al cierre de ayer, en la moneda de la respuesta
  holdings: Record<string, number>; // tenencias en este instante
  flows: Array<{ asset: string; quantity: number }>; // flujos de capital de hoy (+ entrada, − salida)
  pricesEur: Record<string, number>;
}

export function previousDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

const priceAsset = (asset: string) => PRICE_ALIASES[asset] ?? asset;

export async function getDailyPnl(
  query: { from?: string; to?: string; currency?: DisplayCurrency } = {},
): Promise<PnlResponse> {
  const currency: DisplayCurrency = query.currency ?? 'EUR';
  const now = Date.now();
  // Días y cierres en la zona de la aplicación (#389).
  const tz = await getAppTimezone(db);
  const today = localDateOf(tz, now);
  const [events, flows] = await Promise.all([loadPositionEvents(), loadCapitalFlows()]);

  const to = query.to ?? today;
  const firstActivity = events.length > 0 ? localDateOf(tz, events.reduce((min, e) => Math.min(min, e.at), Infinity)) : to;
  const from = !query.from || query.from < firstActivity ? (firstActivity <= to ? firstActivity : to) : query.from;
  // Referencias de «Comparar con» (#510): al día desde la primera actividad, en segundo plano.
  if (events.length > 0) asegurarCierresReferencia(firstActivity, tz);
  const empty: PnlResponse = { currency, from, to, timezone: tz, refreshing: false, totalPnl: 0, twrPct: 0, dietzPct: 0, peakCapitalPct: 0, days: [], today: null, progreso: { listos: 0, total: 0 }, sinPrecio: [] };
  if (events.length === 0 || from > to) return empty;

  // Día anterior (base) + días pedidos. El día de hoy se valora en este instante.
  const allDays = [previousDay(from), ...daysBetween(from, to)];
  const instants = allDays.map(d => (d === today ? now : closeInstant(tz, d).getTime()));
  const holdings = holdingsAtInstants(events, instants);

  // ── Precios: caché de cierres, arrastre del último conocido y vivo para hoy ──
  const assets = new Set<string>();
  for (const h of holdings) for (const a of h.keys()) if (a !== 'EUR') assets.add(priceAsset(a));
  for (const f of flows) if (f.asset !== 'EUR') assets.add(priceAsset(f.asset));
  // En USD hace falta el cierre de USDT de todos los días: es el tipo USD por EUR.
  if (currency === 'USD') assets.add('USDT');
  const cache = await getCachedCloses([...assets], allDays[0], to, tz);
  const live = getAllLivePrices();

  // Por activo: precio de cada día (exacto o arrastrado) y días aún no descargados.
  const pending = new Map<string, { from: string; to: string }>();
  // Solo se descargan días en que el activo estaba en cartera o tuvo un flujo.
  const markPending = (asset: string, day: string) => {
    const range = pending.get(asset);
    pending.set(asset, { from: range && range.from < day ? range.from : day, to: range && range.to > day ? range.to : day });
  };
  // Activo sin ninguna cotización en el rango y ya intentado (#838): no se espera más.
  const sinPrecio = new Set<string>();
  const sinCotizacion = (asset: string, day: string): boolean =>
    asset !== 'USDT' && sinCotizacionVigente(asset, tz, day)
    && ![...(cache.get(asset)?.values() ?? [])].some(p => p > 0);
  const priceTable = new Map<string, Array<number | null>>();
  const pendingDay = new Array<boolean>(allDays.length).fill(false);
  for (const asset of assets) {
    const closes = cache.get(asset);
    let last: number | null = null;
    priceTable.set(asset, allDays.map((day, i) => {
      if (day === today) {
        const lp = live.get(asset);
        return lp && lp > 0 ? lp : last;
      }
      const cached = closes?.get(day);
      if (cached === undefined) {
        if (heldOn(holdings[i], asset) || (currency === 'USD' && asset === 'USDT')) {
          if (sinCotizacion(asset, day)) sinPrecio.add(asset);
          else { markPending(asset, day); pendingDay[i] = true; }
        }
        return last;
      }
      if (cached > 0) last = cached;
      // Marca «sin precio en ninguna fuente» (-1) sin precio anterior que arrastrar (#838).
      else if (last === null && heldOn(holdings[i], asset)) sinPrecio.add(asset);
      return last;
    }));
  }
  // Moneda de visualización (#175): en USD cada importe en EUR del día i se
  // divide por el precio de 1 USDT en EUR de ese mismo cierre (o en vivo hoy).
  const usdtEur = priceTable.get('USDT');
  const fxAt = (i: number): number | null => {
    if (currency === 'EUR') return 1;
    const rate = usdtEur?.[i];
    return rate && rate > 0 ? 1 / rate : null;
  };
  const priceOf = (asset: string, i: number) => {
    const eur = priceTable.get(priceAsset(asset))?.[i] ?? null;
    const fx = fxAt(i);
    return eur === null || fx === null ? null : eur * fx;
  };
  for (let i = 0; i < allDays.length; i++) if (fxAt(i) === null) pendingDay[i] = true;

  // ── Flujos de capital agrupados por día (cierre anterior, cierre] ──
  const inflow = new Array<number>(allDays.length).fill(0);
  const outflow = new Array<number>(allDays.length).fill(0);
  const netCapitalFlow = new Array<number>(allDays.length).fill(0);
  const capitalIn = new Array<number>(allDays.length).fill(0);
  const capitalOut = new Array<number>(allDays.length).fill(0);
  const todayIdx = allDays[allDays.length - 1] === today ? allDays.length - 1 : -1;
  const todayFlows: LiveDayBase['flows'] = [];
  for (const f of flows) {
    const i = dayIndexFor(f.at, instants);
    if (i <= 0) continue; // anterior al rango o del propio día base
    if (i === todayIdx) todayFlows.push({ asset: f.asset === 'EUR' ? 'EUR' : priceAsset(f.asset), quantity: f.quantity });
    const price = f.asset === 'EUR' ? fxAt(i) : priceOf(f.asset, i);
    const flowAsset = priceAsset(f.asset);
    const flowSinPrecio = f.asset !== 'EUR' && sinCotizacion(flowAsset, allDays[i]);
    if (f.asset !== 'EUR' && allDays[i] !== today && cache.get(flowAsset)?.get(allDays[i]) === undefined) {
      if (flowSinPrecio) sinPrecio.add(flowAsset);
      else { markPending(flowAsset, allDays[i]); pendingDay[i] = true; }
    }
    if (price === null) { if (!flowSinPrecio) pendingDay[i] = true; continue; }
    const eur = Math.abs(f.quantity) * price;
    if (f.quantity > 0) inflow[i] += eur; else outflow[i] += eur;
    if (f.kind === 'capital') {
      netCapitalFlow[i] += f.quantity > 0 ? eur : -eur;
      if (f.quantity > 0) capitalIn[i] += eur; else capitalOut[i] += eur;
    }
  }

  // ── Valoración y P&L ──
  const valueAt = (i: number) => valueHoldings(holdings[i], a => priceOf(a, i), fxAt(i) ?? 0).value;
  // Coste y EUR neto de cada cierre (#507), para las tarjetas del Dashboard.
  const { coste, eurNeto } = await costeYNetoEn(instants, currency, allDays.map((_, i) => fxAt(i)));
  const valuations: DayValuation[] = allDays.slice(1).map((date, k) => {
    const i = k + 1;
    return {
      date, value: valueAt(i), inflow: inflow[i], outflow: outflow[i], netCapitalFlow: netCapitalFlow[i],
      capitalIn: capitalIn[i], capitalOut: capitalOut[i],
      complete: !pendingDay[i], live: date === today,
      cost: coste[i], eurNet: eurNeto[i],
    };
  });
  const { days, totalPnl, twrPct, dietzPct, peakCapitalPct } = computeDailyPnl(valueAt(0), valuations);

  const refreshing = pending.size > 0;
  if (refreshing) schedulePrefetch(pending, tz);
  // Sin el cierre completo de ayer, el P&L de hoy compararía con una cartera a
  // medio valorar (casi todo saldría como ganancia): mejor no darlo (#334).
  const liveDay = todayIdx > 0 && !pendingDay[todayIdx - 1]
    ? liveDayBase(today, valueAt(todayIdx - 1), holdings[todayIdx], todayFlows, priceTable, todayIdx)
    : null;
  const progreso = { listos: assets.size - pending.size, total: assets.size };
  return {
    currency, from, to, timezone: tz, refreshing, totalPnl, twrPct, dietzPct, peakCapitalPct, days, today: liveDay, progreso,
    sinPrecio: [...sinPrecio].sort(),
  };
}

function liveDayBase(
  date: string,
  previousValue: number,
  held: ReadonlyMap<string, number>,
  flows: LiveDayBase['flows'],
  priceTable: ReadonlyMap<string, Array<number | null>>,
  index: number,
): LiveDayBase {
  const holdings: Record<string, number> = {};
  for (const [asset, qty] of held) {
    if (qty === 0) continue;
    const key = asset === 'EUR' ? 'EUR' : priceAsset(asset);
    holdings[key] = (holdings[key] ?? 0) + qty;
  }
  const pricesEur: Record<string, number> = {};
  for (const asset of new Set([...Object.keys(holdings), ...flows.map(f => f.asset), 'USDT'])) {
    const price = priceTable.get(asset)?.[index];
    if (asset !== 'EUR' && price && price > 0) pricesEur[asset] = price;
  }
  return { date, previousValue: redondearEur(previousValue), holdings, flows, pricesEur };
}

function heldOn(h: ReadonlyMap<string, number>, asset: string): boolean {
  for (const [a, qty] of h) if (priceAsset(a) === asset && qty !== 0) return true;
  return false;
}

// Índice del primer instante ≥ at (búsqueda binaria; los instantes son crecientes).
function dayIndexFor(at: number, instants: readonly number[]): number {
  let lo = 0, hi = instants.length - 1;
  if (at > instants[hi]) return -1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (instants[mid] >= at) hi = mid; else lo = mid + 1;
  }
  return lo;
}

// ── Precarga en segundo plano, una a la vez y con enfriamiento ─────────────
let prefetching: Promise<void> | null = null;
let lastPrefetchAt = 0;
const PREFETCH_COOLDOWN_MS = 60_000;

// Activos que se intentaron descargar sin obtener ninguna cotización (#838), por
// activo y zona, con el rango intentado y el instante. Solo se anota cuando las
// fuentes respondieron sin datos: un fallo de red o de un proveedor deja el día
// pendiente y se reintenta con el ciclo normal. Mientras dura la marca, los días
// de ese rango no quedan pendientes por el activo; al caducar, o fuera del rango,
// se vuelve a intentar (red recuperada, precio publicado, rango distinto).
const SIN_COTIZACION_TTL_MS = 30 * 60_000;
const sinCotizacionDesde = new Map<string, { desde: number; from: string; to: string }>();
const claveSinCotizacion = (asset: string, tz: string) => `${asset}|${tz}`;

function sinCotizacionVigente(asset: string, tz: string, day: string): boolean {
  const m = sinCotizacionDesde.get(claveSinCotizacion(asset, tz));
  return m !== undefined && Date.now() - m.desde < SIN_COTIZACION_TTL_MS && day >= m.from && day <= m.to;
}

/** Solo para tests: olvida los activos dados por sin cotización. */
export function olvidarSinCotizacion(): void {
  sinCotizacionDesde.clear();
  lastPrefetchAt = 0;
}

function schedulePrefetch(ranges: ReadonlyMap<string, { from: string; to: string }>, tz: string): void {
  if (prefetching || Date.now() - lastPrefetchAt < PREFETCH_COOLDOWN_MS) return;
  lastPrefetchAt = Date.now();
  const work = [...ranges];
  prefetching = (async () => {
    for (const [asset, { from, to }] of work) {
      let fuenteCaida = false;
      const r = await prefetchCloseRange(asset, from, to, tz).catch(e => {
        console.error(`[PNL] Precarga de cierres de ${asset} fallida:`, (e as Error).message);
        fuenteCaida = true;
        return undefined;
      });
      if (r?.fuenteCaida) fuenteCaida = true;
      const clave = claveSinCotizacion(asset, tz);
      // Las fuentes respondieron sin ningún cierre positivo: el activo no tiene
      // cotización y se da por sin precio en lugar de dejar el día pendiente (#838).
      const guardados = fuenteCaida ? null : await getCachedCloses([asset], from, to, tz).catch(() => null);
      const hayPrecio = [...(guardados?.get(asset)?.values() ?? [])].some(p => p > 0);
      if (guardados && !hayPrecio) sinCotizacionDesde.set(clave, { desde: Date.now(), from, to });
      else sinCotizacionDesde.delete(clave);
    }
  })().finally(() => { prefetching = null; });
}

/** Solo para tests: espera a que termine la precarga en curso. */
export function waitForPrefetch(): Promise<void> {
  return prefetching ?? Promise.resolve();
}

/**
 * Preparación de los históricos (#334): cierres descargados de todo el periodo
 * con actividad. Lanza la precarga de lo que falte. El dashboard no muestra
 * cifras derivadas del histórico hasta que está completo.
 */
export async function estadoPreparacion(): Promise<{ completo: boolean; progreso: { listos: number; total: number } }> {
  const r = await getDailyPnl();
  return { completo: !r.refreshing, progreso: r.progreso };
}
