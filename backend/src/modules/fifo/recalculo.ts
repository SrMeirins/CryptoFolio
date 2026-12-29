import { db } from '../../db/client';
import { loadAssetMetadata } from '../prices/binance';
import { registrarRepeticion, runFifoEngine, type FifoRunResult } from './engine';
import { leerMarca } from './recalculoPendiente';
import { textoComisionMayor } from './comisionMayor';
import { textoSinPrecio } from './sinPrecio';
import { agruparDeficits, textoDeficitOperacion } from './avisoDeficit';

// Recálculo del FIFO con su avance visible para toda la aplicación (#712). Lo usan
// /fifo/run, /fifo/run/stream, la restauración de copias y, en segundo plano y
// agrupado, las escrituras manuales (#713). Todos comparten una sola cola (#737):
// como mucho un recálculo en marcha y otro pendiente, al que se suman las
// peticiones que llegan mientras el primero corre.

export type EstadoRecalculo =
  | { estado: 'ok' }
  | { estado: 'en-curso'; fase: 'precios' | 'fifo'; done: number; total: number }
  | { estado: 'fallido' };

// Cambios en curso de `cambiarYRecalcular`: cuentan como recálculo en curso.
let cambiando = 0;
let avance: { fase: 'precios' | 'fifo'; done: number; total: number } = { fase: 'precios', done: 0, total: 0 };

/** «ok» salvo que los datos se hayan sustituido y aún no haya lotes que les correspondan. */
export async function estadoRecalculo(): Promise<EstadoRecalculo> {
  // Antes de consultar: si termina entre medias, la marca ya no está y sale «ok».
  const enCurso = activo();
  if ((await leerMarca(db)) === null) return { estado: 'ok' };
  return enCurso ? { estado: 'en-curso', ...avance } : { estado: 'fallido' };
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

/** Ejecuta el motor (que precarga sus precios), anotando la fase y el avance. */
async function ejecutar(oyentes: ReadonlySet<(done: number, total: number) => void>): Promise<FifoRunResult> {
  await loadAssetMetadata();
  const result = await runFifoEngine((done, total) => {
    avance = { fase: 'fifo', done, total };
    for (const o of oyentes) o(done, total);
  });
  anotarAvisos(result);
  return result;
}

/**
 * Recalcula y devuelve el resultado. Si ya hay uno pendiente, se suma a él; si
 * hay uno en marcha, espera al siguiente, que verá los cambios confirmados
 * hasta que empiece (#737).
 */
export function recalcular(onProgress?: (done: number, total: number) => void): Promise<FifoRunResult> {
  return encolar({ onProgress, ventana: false });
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


/**
 * Aplica un cambio que deja la marca de pendiente y lanza el recálculo sin
 * esperarlo. Cuenta como en curso desde antes del cambio, para que no haya un
 * instante en el que la marca se vea como un fallo. Si `cambio` devuelve false,
 * no se recalcula.
 */
export async function cambiarYRecalcular<T>(contexto: string, cambio: () => Promise<T>): Promise<T> {
  if (!activo()) avance = { fase: 'precios', done: 0, total: 0 };
  cambiando++;
  try {
    const valor = await cambio();
    if (valor !== false) void encolar({ contexto, ventana: false }).catch(() => undefined);
    return valor;
  } finally {
    cambiando--;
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

interface Tanda {
  /** Escrituras programadas: su fallo se registra con este contexto. */
  contextos: Set<string>;
  oyentes: Set<(done: number, total: number) => void>;
  hecha: Promise<FifoRunResult>;
  resolver: (r: FifoRunResult) => void;
  rechazar: (e: unknown) => void;
  /** Ya espera la ventana de agrupar. */
  armada: boolean;
  /** Alguien espera su resultado (`recalcular`): no espera la ventana. */
  directa: boolean;
}

// Tanda pendiente (esperando la ventana o a que acabe la que corre) y la que corre.
let siguiente: Tanda | null = null;
let corriendo: Promise<void> | null = null;
let temporizador: ReturnType<typeof setTimeout> | null = null;

const activo = () => cambiando > 0 || siguiente !== null || corriendo !== null;

function encolar(p: { contexto?: string; onProgress?: (done: number, total: number) => void; ventana: boolean }): Promise<FifoRunResult> {
  if (!siguiente) {
    if (!activo()) avance = { fase: 'precios', done: 0, total: 0 };
    let resolver!: (r: FifoRunResult) => void;
    let rechazar!: (e: unknown) => void;
    const hecha = new Promise<FifoRunResult>((res, rej) => { resolver = res; rechazar = rej; });
    // Sin nadie que la espere (solo escrituras programadas), un fallo no debe quedar sin capturar.
    hecha.catch(() => undefined);
    siguiente = { contextos: new Set(), oyentes: new Set(), hecha, resolver, rechazar, armada: false, directa: false };
  }
  const tanda = siguiente;
  if (p.contexto) tanda.contextos.add(p.contexto);
  if (p.onProgress) tanda.oyentes.add(p.onProgress);
  if (!p.ventana) tanda.directa = true;
  if (!corriendo) {
    if (!p.ventana) {
      // Una petición directa no espera la ventana de agrupar.
      if (temporizador) clearTimeout(temporizador);
      temporizador = null;
      lanzar();
    } else {
      armar(tanda);
    }
  }
  return tanda.hecha;
}

function armar(tanda: Tanda): void {
  if (tanda.armada) return;
  tanda.armada = true;
  temporizador = setTimeout(lanzar, VENTANA_AGRUPAR_MS);
}

function lanzar(): void {
  temporizador = null;
  const tanda = siguiente as Tanda;
  siguiente = null;
  const contexto = [...tanda.contextos].join(', ');
  // Cada tanda empieza su avance desde cero, aunque la anterior acabe de terminar.
  avance = { fase: 'precios', done: 0, total: 0 };
  corriendo = ejecutar(tanda.oyentes)
    .then(result => {
      if (contexto) registrarErrores(contexto, result);
      tanda.resolver(result);
    }, (err: unknown) => {
      if (contexto) registrarFallo(contexto, err);
      tanda.rechazar(err);
    })
    .finally(() => {
      corriendo = null;
      if (siguiente?.directa) lanzar();
      else if (siguiente) armar(siguiente);
    });
}

/**
 * Programa el recálculo tras una escritura ya confirmada y vuelve sin esperarlo.
 * Desde este momento el estado es «en curso», no «fallido», aunque aún no haya
 * empezado. La promesa (nunca falla) se cumple al terminar el recálculo que
 * incluye esta escritura; un fallo queda en el registro y en el estado.
 */
export function programarRecalculo(contexto: string): Promise<void> {
  const hecha = encolar({ contexto, ventana: true });
  let envuelta = envueltas.get(hecha);
  if (!envuelta) {
    envuelta = hecha.then(() => undefined, () => undefined);
    envueltas.set(hecha, envuelta);
  }
  return envuelta;
}

// La misma promesa para todas las escrituras de una tanda.
const envueltas = new WeakMap<Promise<FifoRunResult>, Promise<void>>();

// Un recálculo al que le faltaron precios en su último intento se repite por esta cola (#737).
registrarRepeticion(contexto => { void programarRecalculo(contexto); });

/**
 * Al arrancar (#713): si el servidor se paró con un recálculo pendiente, lo
 * programa, para no dejar el estado en «fallido» hasta que alguien lo pida.
 */
export async function reanudarRecalculoPendiente(): Promise<void> {
  if ((await leerMarca(db)) !== null) void programarRecalculo('al arrancar');
}

/** Se cumple cuando no queda ningún recálculo programado ni en marcha. */
export async function recalculosTerminados(): Promise<void> {
  while (siguiente || corriendo) await (siguiente?.hecha.catch(() => undefined) ?? corriendo);
}
