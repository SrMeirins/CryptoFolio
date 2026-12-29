import { db } from '../../db/client';
import { SIN_RESUELTAS, type ResueltasPreparadas } from './resueltas';
import { Exchange, parseExchangeCsv, type OpcionesLectura } from './exchanges';
import { importCsvFile, ImportResult } from './importer';
import type { ResumenImportacion } from './resumenImportacion';
import { destinosDeRetiros } from './retiradas/destinosDb';
import { conComision } from './retiradas/comision';
import { clavesDeLlegadas, type Nueva } from './llegadasEmparejadas';
import type { FifoRunResult } from '../fifo/engine';
import { recalcular } from '../fifo/recalculo';
import { loadAssetMetadata, getHistoricalPriceEur } from '../prices/binance';
import { setCoinGeckoStatusCallback, prefetchHistoricalPrices as prefetchCoinGeckoHistoricalPrices } from '../prices/coingecko';

// Fases de negocio de POST /api/imports/confirm, extraídas de routes/imports.ts
// para que el router quede como transporte puro (SSE/CORS/multer). Cada fase
// recibe un emisor de progreso genérico (no atado a SSE) — el router le pasa
// una función que escribe al stream; cualquier otro consumidor (tests, una
// futura cola en background) puede pasar otra implementación.
/**
 * Datos extra de un evento (#324): `espera` (segundos de una espera por rate
 * limit), `soloProgreso` (avance sin interés para el log) y `resumen` (evento final).
 */
export interface ExtraEvento {
  espera?: number; soloProgreso?: boolean; resumen?: ResumenImportacion;
  /** Las operaciones se importaron, pero el FIFO no se recalculó (#703): no hay que reintentar. */
  fifoFallido?: boolean;
}
export type ProgressEmitter = (phase: string, message: string, progress?: number, total?: number, extra?: ExtraEvento) => void;

export interface ResumenPrecios { necesarios: number; obtenidos: number; sinPrecio: { activo: string; fecha: string }[] }
const MAX_SIN_PRECIO = 50;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DepositGateResult {
  blocked: boolean;
  missingCount: number;
}

// GATE 0: comprobar depósitos externos ANTES de importar nada — depósitos del
// CSV con needsCostReview que no están ya en DB ni tienen coste en este envío.
// Devuelve las claves que faltan (`faltan`) y las filas del archivo (`nuevas`): la ruta
// descuenta después los depósitos que son la llegada de un traspaso (#693).
export async function checkPreImportDepositGate(
  exchange: Exchange,
  fileBuffer: Buffer,
  depositCostsRaw: Record<string, number | null>,
  lectura: OpcionesLectura = {},
  retiradasBuffers: readonly Buffer[] = [],
): Promise<DepositGateResult & { preparse: Awaited<ReturnType<typeof parseExchangeCsv>>; faltan: string[]; nuevas: Nueva[] }> {
  const preparse = await parseExchangeCsv(exchange, fileBuffer, lectura);
  const csvExternalDeposits = preparse.transactions.filter(tx => tx.needsCostReview);

  const csvDepHashes = csvExternalDeposits.map(tx => tx.rawRowHashes[0]).filter(Boolean);
  const alreadyInDbRes = csvDepHashes.length > 0
    ? await db.query('SELECT row_hash FROM raw_transactions WHERE row_hash = ANY($1)', [csvDepHashes])
    : { rows: [] };
  const alreadyInDbHashes = new Set(alreadyInDbRes.rows.map((r: { row_hash: string }) => r.row_hash));

  const missingNewDeposits = csvExternalDeposits.filter(tx => {
    const key = tx.rawRowHashes[0];
    return key && !alreadyInDbHashes.has(key) && !(key in depositCostsRaw);
  });

  const dbPendingRes = await db.query(
    `SELECT id::text FROM transactions
     WHERE deposito_externo AND operation_type = 'DEPOSIT_CRYPTO' AND price_per_unit IS NULL`
  );
  const dbPendingIds: string[] = dbPendingRes.rows.map((r: { id: string }) => r.id);
  const missingDbDeposits = dbPendingIds.filter(id => !(id in depositCostsRaw));

  // Filas del archivo que aún no están guardadas, para emparejar con el resto del lote.
  const hashes = preparse.transactions.map(tx => tx.rawRowHashes[0]).filter(Boolean);
  const guardadas = hashes.length > 0
    ? new Set((await db.query('SELECT row_hash FROM raw_transactions WHERE row_hash = ANY($1)', [hashes])).rows.map((r: { row_hash: string }) => r.row_hash))
    : new Set<string>();
  // Los retiros con el hash y la comisión que les pondrá el importador: sin ellos el gate
  // podría emparejar lo que el motor no empareja (hashes distintos) o al revés.
  const { destinos } = await destinosDeRetiros(exchange, preparse, retiradasBuffers);
  const nuevas: Nueva[] = preparse.transactions.map(tx => {
    const destino = destinos.get(tx.rawRowHashes[0]);
    const base = tx.operationType === 'WITHDRAW' ? conComision(tx, destino?.fee ?? null) : tx;
    return { ...base, isNew: !guardadas.has(tx.rawRowHashes[0]), ...(destino ? { destino } : {}) };
  });

  const faltan = [...missingNewDeposits.map(tx => tx.rawRowHashes[0]), ...missingDbDeposits];
  const missingCount = faltan.length;
  return { blocked: missingCount > 0, missingCount, preparse, faltan, nuevas };
}

// GATE posterior: antes de correr FIFO, ningún depósito externo debe quedar
// sin coste de adquisición asignado (puede haber cambiado tras la fase de import).
export async function checkPendingDepositGate(): Promise<DepositGateResult> {
  const pendingDepRes = await db.query(
    `SELECT id::text AS id FROM transactions
     WHERE deposito_externo AND operation_type = 'DEPOSIT_CRYPTO' AND price_per_unit IS NULL`
  );
  // Ya con todo importado, los depósitos que son la llegada de un traspaso no necesitan coste (#693).
  const exentos = pendingDepRes.rows.length > 0 ? await clavesDeLlegadas(db, []) : new Set<string>();
  const missingCount = pendingDepRes.rows.filter((r: { id: string }) => !exentos.has(r.id)).length;
  return { blocked: missingCount > 0, missingCount };
}

// Separa depositCosts en actualizaciones de transacciones ya existentes en DB
// (claves UUID) vs costes de depósitos nuevos que trae este CSV (claves hash).
// null = usuario marcó "desconocido" — cuenta como revisado, no se aplica.
export function splitDepositCosts(depositCostsRaw: Record<string, number | null>): {
  existingDepositUpdates: Array<{ id: string; pricePerUnit: number }>;
  newDepositCosts: Record<string, number>;
} {
  const existingDepositUpdates = Object.entries(depositCostsRaw)
    .filter(([key, val]) => UUID_REGEX.test(key) && val !== null)
    .map(([id, pricePerUnit]) => ({ id, pricePerUnit: pricePerUnit as number }));

  const newDepositCosts: Record<string, number> = Object.fromEntries(
    Object.entries(depositCostsRaw)
      .filter(([key, val]) => !UUID_REGEX.test(key) && val !== null)
      .map(([k, v]) => [k, v as number])
  );

  return { existingDepositUpdates, newDepositCosts };
}

export async function applyExistingDepositCostUpdates(
  updates: Array<{ id: string; pricePerUnit: number }>,
): Promise<void> {
  for (const { id, pricePerUnit } of updates) {
    const amtRes = await db.query('SELECT amount FROM transactions WHERE id = $1', [id]);
    if (amtRes.rows[0]) {
      const costAmount = parseFloat(amtRes.rows[0].amount) * pricePerUnit;
      await db.query(
        'UPDATE transactions SET price_per_unit = $1, cost_amount = $2, updated_at = NOW() WHERE id = $3',
        [pricePerUnit, costAmount, id]
      );
    }
  }
}

export async function importTransactionsPhase(
  fileBuffer: Buffer,
  filename: string,
  withdrawalDestinations: Record<string, string>,
  newDepositCosts: Record<string, number>,
  exchange: Exchange,
  emit: ProgressEmitter,
  retiradasBuffers: readonly Buffer[] = [],
  lectura: OpcionesLectura = {},
  resueltas: ResueltasPreparadas = SIN_RESUELTAS,
): Promise<ImportResult> {
  const IMPORT_REPORT_EVERY = 5;
  let lastImportReport = 0;

  const importResult = await importCsvFile(
    fileBuffer,
    filename,
    withdrawalDestinations,
    newDepositCosts,
    (done, total, asset, operation) => {
      if (done - lastImportReport >= IMPORT_REPORT_EVERY || done === total) {
        lastImportReport = done;
        const label = asset && operation ? `${asset} · ${operation}` : 'Procesando...';
        emit('importing', label, done, total, { soloProgreso: true });
      }
    },
    (message, progress, total) => {
      emit('importing', message, progress, total);
    },
    exchange,
    retiradasBuffers,
    lectura,
    resueltas,
  );

  emit('importing', `✓ ${importResult.newTransactions} transacciones nuevas importadas (${importResult.duplicateRows} duplicadas ignoradas)`);
  if (importResult.editedKept > 0) emit('importing', `${importResult.editedKept} transacciones editadas a mano se han respetado`);
  if (importResult.originalRowsCompleted > 0) emit('importing', `${importResult.originalRowsCompleted} filas originales completadas en importaciones anteriores`);
  if (importResult.orphanBuysReclassified > 0) emit('importing', `${importResult.orphanBuysReclassified} compras sin pago en el CSV pasan de airdrop a compra`);
  if (importResult.errors.length > 0) {
    emit(
      'importing',
      `⚠ ${importResult.errors.length} fila(s) excluidas del import — revisa manualmente: ` +
      importResult.errors.join(' | ')
    );
  }

  return importResult;
}

// FASE 2: detecta y precarga los precios históricos que faltan (Binance →
// CoinGecko fallback), en lotes con concurrencia acotada.
export async function fetchMissingHistoricalPrices(emit: ProgressEmitter): Promise<ResumenPrecios> {
  emit('prices', 'Detectando precios históricos necesarios...');
  await loadAssetMetadata();

  const txRes = await db.query(
    `SELECT DISTINCT cost_asset AS symbol, DATE(timestamp) AS date
     FROM transactions
     WHERE cost_asset IS NOT NULL AND cost_asset NOT IN ('EUR')
       AND operation_type IN ('BUY', 'SELL')
     UNION
     SELECT DISTINCT fee_asset AS symbol, DATE(timestamp) AS date
     FROM transactions
     WHERE fee_asset IS NOT NULL AND fee_asset NOT IN ('EUR')
     ORDER BY date`
  );

  const required = txRes.rows.map((r: { symbol: string; date: string }) => ({
    symbol: r.symbol,
    date: new Date(r.date),
  }));

  // Deduplicar pares symbol|date y filtrar los ya cacheados — 1 sola query batch
  const uniquePairs = new Map<string, Date>();
  for (const { symbol, date } of required) {
    const key = `${symbol}|${date.toISOString().slice(0, 10)}`;
    if (!uniquePairs.has(key)) uniquePairs.set(key, date);
  }

  const pairList = [...uniquePairs.entries()].map(([key, date]) => ({
    symbol:  key.split('|')[0],
    dateStr: key.split('|')[1],
    date,
  }));

  let toFetchList: Array<{ symbol: string; date: Date }> = [];

  if (pairList.length > 0) {
    const symbols  = [...new Set(pairList.map(p => p.symbol))];
    const dateStrs = [...new Set(pairList.map(p => p.dateStr))];
    const cachedRes = await db.query(
      `SELECT asset, price_date::text AS price_date
       FROM price_cache
       WHERE asset = ANY($1) AND price_date::text = ANY($2)`,
      [symbols, dateStrs]
    );
    const cachedSet = new Set(
      cachedRes.rows.map((r: { asset: string; price_date: string }) => `${r.asset}|${r.price_date}`)
    );
    toFetchList = pairList.filter(p => !cachedSet.has(`${p.symbol}|${p.dateStr}`));
  }

  const toFetch = toFetchList.length;

  if (toFetch === 0) {
    emit('prices', '✓ Todos los precios históricos en caché');
    return { necesarios: 0, obtenidos: 0, sinPrecio: [] };
  }
  const sinPrecio: ResumenPrecios['sinPrecio'] = [];
  let sinPrecioTotal = 0;

  emit('prices', `Cargando ${toFetch} precios históricos (Binance → CoinGecko fallback)...`, 0, toFetch);

  // Activar callback CoinGecko para que rate limits aparezcan en fase 'prices'
  setCoinGeckoStatusCallback((msg, info) => emit('prices', msg, undefined, undefined, info?.esperaSeg ? { espera: info.esperaSeg } : undefined));

  try {
    // Pre-warm CoinGecko solo para activos que dependen de CoinGecko (no Binance).
    // BNB, USDT, DOGE, etc. tienen par Binance — van directo al bucle individual.
    // Solo activos con price_source='coingecko' (ej: LUNC) van aquí.
    // eur_direct / usdt_proxy / fiat ya tienen precio desde Binance — no necesitan CoinGecko.
    const allSymbols = [...new Set(toFetchList.map(p => p.symbol))];
    const geckoRes = await db.query(
      `SELECT symbol FROM asset_metadata
       WHERE symbol = ANY($1) AND coingecko_id IS NOT NULL
         AND price_source NOT IN ('eur_direct', 'usdt_proxy', 'fiat')`,
      [allSymbols]
    );
    const geckoSymbols = new Set(geckoRes.rows.map((r: { symbol: string }) => r.symbol));
    const geckoToFetch = toFetchList.filter(p => geckoSymbols.has(p.symbol));

    if (geckoToFetch.length > 0) {
      const geckoAssets = [...new Set(geckoToFetch.map(p => p.symbol))];
      emit('prices', `🔄 Pre-cargando CoinGecko para: ${geckoAssets.join(', ')} (${geckoToFetch.length} fecha${geckoToFetch.length !== 1 ? 's' : ''})...`);
      await prefetchCoinGeckoHistoricalPrices(geckoToFetch);

      // Re-evaluar qué queda sin caché tras el prefetch
      const warmCachedRes = await db.query(
        `SELECT asset, price_date::text AS price_date FROM price_cache
         WHERE asset = ANY($1) AND price_date::text = ANY($2)`,
        [geckoAssets, [...new Set(geckoToFetch.map(p => p.date.toISOString().slice(0, 10)))]]
      );
      const warmCachedSet = new Set(
        warmCachedRes.rows.map((r: { asset: string; price_date: string }) => `${r.asset}|${r.price_date}`)
      );
      toFetchList = toFetchList.filter(p =>
        !geckoSymbols.has(p.symbol) || !warmCachedSet.has(`${p.symbol}|${p.date.toISOString().slice(0, 10)}`)
      );
    }

    // Concurrencia 10: Binance no tiene rate limit; CoinGecko está serializado
    // por su cola interna (6.5s entre llamadas) independientemente de cuántas
    // llamadas concurrentes haya — el cuello de botella lo gestiona la cola.
    const CONCURRENCY = 10;
    let done = 0;
    for (let i = 0; i < toFetchList.length; i += CONCURRENCY) {
      const batch = toFetchList.slice(i, i + CONCURRENCY);
      await Promise.allSettled(
        batch.map(async ({ symbol, date }) => {
          const dateStr = date.toISOString().slice(0, 10);
          const price = (await getHistoricalPriceEur(symbol, date).catch(() => null)) ?? 0;
          done++;
          if (!(price > 0)) {
            sinPrecioTotal++;
            if (sinPrecio.length < MAX_SIN_PRECIO) sinPrecio.push({ activo: symbol, fecha: dateStr });
          }
          const label = price > 0
            ? `✓ ${symbol} @ ${dateStr}`
            : `— ${symbol} @ ${dateStr} (sin precio)`;
          emit('prices', label, done, toFetchList.length);
        })
      );
    }
  } finally {
    setCoinGeckoStatusCallback(undefined);
  }
  return { necesarios: toFetch, obtenidos: toFetch - sinPrecioTotal, sinPrecio };
}

/** El FIFO falló tras importar: las operaciones quedan guardadas y los lotes, como estaban (#703). */
export class FifoImportacionError extends Error {
  constructor() {
    super('Operaciones importadas, pero no se pudo recalcular el FIFO. Ejecútalo en Ajustes, Datos, Mantenimiento.');
    this.name = 'FifoImportacionError';
  }
}

// FASE 3: ejecuta el motor FIFO y emite un resumen legible de resultado,
// agrupando advertencias repetidas para no saturar el log del cliente.
export async function runFifoPhase(emit: ProgressEmitter): Promise<FifoRunResult> {
  emit('fifo', 'Ejecutando motor FIFO...');
  let fifoResult: FifoRunResult;
  try {
    fifoResult = await recalcular((done, total) => emit('fifo', 'Calculando FIFO', done, total, { soloProgreso: true }));
  } catch (err) {
    // El recálculo se deshizo entero (#703): se avisa sin el detalle interno de la BD.
    console.error('[ERROR] FIFO tras importar:', err instanceof Error ? err.stack ?? err.message : err);
    throw new FifoImportacionError();
  }
  emit('fifo', `✓ FIFO completado: ${fifoResult.lotsCreated} lotes, ${fifoResult.lotsConsumed} consumos`);

  if (fifoResult.errors.length > 0) {
    emit('fifo', `⚠ ${fifoResult.errors.length} advertencia${fifoResult.errors.length > 1 ? 's' : ''} FIFO:`);
    // Agrupar mensajes repetidos: "Sin lotes abiertos para USDT" × N
    const grouped = new Map<string, number>();
    for (const err of fifoResult.errors) {
      // Normalizar: quitar wallet_id UUID para agrupar mejor
      const key = err.replace(/\s+\([0-9a-f-]{36}\)/gi, '').replace(/wallet [0-9a-f-]{36}/gi, 'wallet');
      grouped.set(key, (grouped.get(key) ?? 0) + 1);
    }
    const MAX_GROUPS = 20;
    let shown = 0;
    for (const [msg, count] of [...grouped.entries()].sort((a, b) => b[1] - a[1])) {
      if (shown >= MAX_GROUPS) break;
      emit('fifo', count > 1 ? `  ⚠ ${msg} (×${count})` : `  ⚠ ${msg}`);
      shown++;
    }
    if (grouped.size > MAX_GROUPS) {
      emit('fifo', `  ... y ${grouped.size - MAX_GROUPS} tipos más de advertencias`);
    }
  }

  const netGP = fifoResult.totalGainEur + fifoResult.totalLossEur;
  emit('fifo', `G/P neto: ${netGP >= 0 ? '+' : ''}${netGP.toFixed(2)}€`);

  return fifoResult;
}
