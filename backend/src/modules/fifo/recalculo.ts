import { db } from '../../db/client';
import { loadAssetMetadata, prefetchHistoricalPrices } from '../prices/binance';
import { runFifoEngine, type FifoRunResult } from './engine';
import { RECALCULO_PENDIENTE_KEY } from './recalculoPendiente';

// Recálculo del FIFO con su avance visible para toda la aplicación (#712). Lo usan
// /fifo/run, /fifo/run/stream y la restauración de copias.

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
  const { rows } = await db.query('SELECT 1 FROM app_config WHERE key = $1', [RECALCULO_PENDIENTE_KEY]);
  if (rows.length === 0) return { estado: 'ok' };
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

/** Precarga los precios y ejecuta el motor, anotando la fase y el avance. */
export async function recalcular(onProgress?: (done: number, total: number) => void): Promise<FifoRunResult> {
  if (enMarcha === 0) avance = { fase: 'precios', done: 0, total: 0 };
  enMarcha++;
  try {
    await prefetchRequiredPrices();
    return await runFifoEngine((done, total) => {
      avance = { fase: 'fifo', done, total };
      onProgress?.(done, total);
    });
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

function recalcularEnSegundoPlano(contexto: string): void {
  recalcular().then(
    result => {
      const errores = result?.errors ?? [];
      if (errores.length === 0) return;
      const ids = errores.flatMap(m => ID_OPERACION.exec(m)?.[1] ?? []);
      console.error(`[ERROR] Recálculo FIFO ${contexto}: ${errores.length} operaciones con error, ids: ${ids.join(', ')}`);
    },
    (err: unknown) => console.error(`[ERROR] Recálculo FIFO ${contexto}: ${describirError(err)}`),
  );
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
