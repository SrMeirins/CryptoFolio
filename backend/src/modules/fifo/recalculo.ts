import { db } from '../../db/client';
import { loadAssetMetadata, prefetchHistoricalPrices } from '../prices/binance';
import { runFifoEngine, type FifoRunResult } from './engine';
import { leerMarca } from './recalculoPendiente';
import { textoComisionMayor } from './comisionMayor';
import { textoSinPrecio } from './sinPrecio';
import { agruparDeficits, textoDeficitOperacion } from './avisoDeficit';

// Recálculo del FIFO con su avance visible para toda la aplicación (#712). Lo usan
// /fifo/run, /fifo/run/stream, la restauración de copias y, en segundo plano y
// agrupado, las escrituras manuales (#713).

export type EstadoRecalculo =
  | { estado: 'ok' }
  | { estado: 'en-curso'; fase: 'precios' | 'fifo'; done: number; total: number }
  | { estado: 'fallido' };

let enMarcha = 0;
let avance: { fase: 'precios' | 'fifo'; done: number; total: number } = { fase: 'precios', done: 0, total: 0 };

/** «ok» salvo que los datos se hayan sustituido y aún no haya lotes que les correspondan. */
export async function estadoRecalculo(): Promise<EstadoRecalculo> {
  // Antes de consultar: si termina entre medias, la marca ya no está y sale «ok».
  const activo = enMarcha > 0;
  if ((await leerMarca(db)) === null) return { estado: 'ok' };
  return activo ? { estado: 'en-curso', ...avance } : { estado: 'fallido' };
}

// Precios históricos que necesita el motor, precargados antes de ejecutarlo
// (respeta el límite de peticiones automáticamente).
async function prefetchRequiredPrices(): Promise<void> {
  await loadAssetMetadata();
  const txRes = await db.query(
    `SELECT DISTINCT cost_asset AS symbol, DATE(timestamp) AS date
     FROM transactions
     WHERE cost_asset IS NOT NULL
       AND cost_asset NOT IN ('EUR')
       AND operation_type IN ('BUY', 'SELL')
     UNION
     SELECT DISTINCT fee_asset AS symbol, DATE(timestamp) AS date
     FROM transactions
     WHERE fee_asset IS NOT NULL
       AND fee_asset NOT IN ('EUR')
     ORDER BY date`
  );
  await prefetchHistoricalPrices(txRes.rows.map((r: { symbol: string; date: string }) => ({ symbol: r.symbol, date: new Date(r.date) })));
}

// Avisos de cada operación en el último recálculo confirmado (#704, #706, #709): la
// pantalla final de «Nueva operación» los pide cuando termina (#713). Solo en
// memoria: se pierden al reiniciar y el recálculo siguiente los sustituye.
let avisosPorOperacion = new Map<string, string[]>();

function anotarAvisos(result: FifoRunResult): void {
  const porOperacion = new Map<string, string[]>();
  const anotar = (txId: string, texto: string) => porOperacion.set(txId, [...(porOperacion.get(txId) ?? []), texto]);
  for (const c of result.comisionesMayores ?? []) anotar(c.txId, textoComisionMayor(c));
  for (const o of result.operacionesSinPrecio ?? []) anotar(o.txId, textoSinPrecio(o));
  // Un aviso por activo, sumado (#847): el principal y los intereses de una devolución van juntos.
  for (const d of agruparDeficits(result.shortfalls ?? [])) anotar(d.txId, textoDeficitOperacion(d));
  avisosPorOperacion = porOperacion;
}

/** Avisos de la operación en el último recálculo; ninguno si no tuvo o aún no se ha recalculado. */
export function avisosDeOperacion(txId: string): string[] {
  return avisosPorOperacion.get(txId) ?? [];
}

/** Precarga los precios y ejecuta el motor, anotando la fase y el avance. */
export async function recalcular(onProgress?: (done: number, total: number) => void): Promise<FifoRunResult> {
  if (enMarcha === 0) avance = { fase: 'precios', done: 0, total: 0 };
  enMarcha++;
  try {
    await prefetchRequiredPrices();
    const result = await runFifoEngine((done, total) => {
      avance = { fase: 'fifo', done, total };
      onProgress?.(done, total);
    });
    anotarAvisos(result);
    return result;
  } finally {
    enMarcha--;
  }
}

// El registro no lleva datos de la cartera: ni el objeto de error (pg añade la
// fila en `detail`) ni los mensajes del motor (activo, fecha y cantidades).
function describirError(err: unknown): string {
  const e = (err ?? {}) as { name?: string; code?: string; stack?: string };
  const traza = (e.stack ?? '').split('\n').filter(l => l.trimStart().startsWith('at ')).join('\n');
  return `name=${e.name ?? typeof err} code=${e.code ?? '-'}\n${traza}`;
}

const ID_OPERACION = /\btx ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

function registrarErrores(contexto: string, result: FifoRunResult | undefined): void {
  const errores = result?.errors ?? [];
  if (errores.length === 0) return;
  const ids = errores.flatMap(m => ID_OPERACION.exec(m)?.[1] ?? []);
  console.error(`[ERROR] Recálculo FIFO ${contexto}: ${errores.length} operaciones con error, ids: ${ids.join(', ')}`);
}

function registrarFallo(contexto: string, err: unknown): void {
  console.error(`[ERROR] Recálculo FIFO ${contexto}: ${describirError(err)}`);
}

function recalcularEnSegundoPlano(contexto: string): void {
  recalcular().then(result => registrarErrores(contexto, result), (err: unknown) => registrarFallo(contexto, err));
}

/**
 * Aplica un cambio que deja la marca de pendiente y lanza el recálculo sin
 * esperarlo. Cuenta como en curso desde antes del cambio, para que no haya un
 * instante en el que la marca se vea como un fallo. Si `cambio` devuelve false,
 * no se recalcula.
 */
export async function cambiarYRecalcular<T>(contexto: string, cambio: () => Promise<T>): Promise<T> {
  if (enMarcha === 0) avance = { fase: 'precios', done: 0, total: 0 };
  enMarcha++;
  try {
    const valor = await cambio();
    if (valor !== false) recalcularEnSegundoPlano(contexto);
    return valor;
  } finally {
    enMarcha--;
  }
}

// ── Recálculo agrupado de las escrituras manuales (#713) ─────────────────────
// Alta, edición, borrado, restauración y conversión de restos responden en
// cuanto se confirma la escritura (que deja la marca de pendiente en su misma
// transacción) y el FIFO se rehace aquí, sin que la respuesta lo espere. Las
// escrituras que llegan dentro de la ventana, o mientras ya se recalcula, se
// agrupan en un único recálculo posterior, que ve todas porque empieza después
// de que se confirmen.

/** Espera desde la primera escritura de una tanda hasta recalcular. */
export const VENTANA_AGRUPAR_MS = 300;

interface Tanda { contextos: Set<string>; hecha: Promise<void>; terminar: () => void }

// Tanda esperando la ventana o a que acabe la que corre; como mucho una.
let siguiente: Tanda | null = null;
let corriendo: Promise<void> | null = null;

function armar(): void {
  setTimeout(lanzar, VENTANA_AGRUPAR_MS);
}

function lanzar(): void {
  const tanda = siguiente as Tanda;
  siguiente = null;
  const contexto = [...tanda.contextos].join(', ');
  // Cada tanda empieza su avance desde cero, aunque la anterior acabe de terminar.
  avance = { fase: 'precios', done: 0, total: 0 };
  corriendo = recalcular()
    .then(result => registrarErrores(contexto, result), (err: unknown) => registrarFallo(contexto, err))
    .finally(() => {
      enMarcha--;
      corriendo = null;
      tanda.terminar();
      if (siguiente) armar();
    });
}

/**
 * Programa el recálculo tras una escritura ya confirmada y vuelve sin esperarlo.
 * Desde este momento el estado es «en curso», no «fallido», aunque aún no haya
 * empezado. La promesa (nunca falla) se cumple al terminar el recálculo que
 * incluye esta escritura; un fallo queda en el registro y en el estado.
 */
export function programarRecalculo(contexto: string): Promise<void> {
  if (!siguiente) {
    if (enMarcha === 0) avance = { fase: 'precios', done: 0, total: 0 };
    enMarcha++;
    let terminar!: () => void;
    const hecha = new Promise<void>(r => { terminar = r; });
    siguiente = { contextos: new Set(), hecha, terminar };
    if (!corriendo) armar();
  }
  siguiente.contextos.add(contexto);
  return siguiente.hecha;
}

/**
 * Al arrancar (#713): si el servidor se paró con un recálculo pendiente, lo
 * programa, para no dejar el estado en «fallido» hasta que alguien lo pida.
 */
export async function reanudarRecalculoPendiente(): Promise<void> {
  if ((await leerMarca(db)) !== null) void programarRecalculo('al arrancar');
}

/** Se cumple cuando no queda ningún recálculo programado ni en marcha. */
export async function recalculosTerminados(): Promise<void> {
  while (siguiente || corriendo) await (siguiente?.hecha ?? corriendo);
}
