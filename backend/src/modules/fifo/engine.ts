import { PoolClient } from 'pg';
import { db } from '../../db/client';
import { Transaction, FifoRunResult, FifoShortfall, COMISION_RED_KEY, DEFICIT_COSTE_CERO_KEY, FIFO_DUST_EPSILON, type OpcionesMotor } from './constants';
import { getOpenLots } from './lotPrimitives';
import { reorderTransactions } from './ordering';
import { fifoOrderBy } from './orderSql';
import { cargarDepositosEmparejados, type Emparejamiento } from './depositosEmparejados';
import { cerrarSinPrecio, guardarSinPrecio } from './sinPrecio';
import { guardarPreciosRendimiento } from './precioRendimiento';
import { getAppTimezone } from '../time/appTimezone';
import { processBuy, processIncome, processFork } from './handlers/acquisitionHandlers';
import { processSell, processLost, processMarginRepay, processTransfer, processFee } from './handlers/dispositionHandlers';
import { leerMarca, quitarMarca } from './recalculoPendiente';

export type { FifoRunResult } from './constants';
export { FIFO_DUST_EPSILON } from './constants';
export { getOpenLots } from './lotPrimitives';

// Clave fija del advisory lock que serializa ejecuciones de runFifoEngine().
// pg_advisory_xact_lock la libera automáticamente al COMMIT/ROLLBACK de la
// transacción — no requiere unlock manual ni riesgo de dejarlo colgado.
const FIFO_ENGINE_LOCK_KEY = `'cryptotracker:fifo_engine'`;

/**
 * @param onProgress opcional (#324): operaciones procesadas sobre el total, para
 *   mostrar el avance en la importación. No altera el cálculo.
 */
export async function runFifoEngine(onProgress?: (done: number, total: number) => void): Promise<FifoRunResult> {
  return db.transaction(client => ejecutarMotor(client, onProgress));
}

/**
 * El cálculo completo sobre un cliente ya dentro de una transacción SQL. Lo usa
 * `runFifoEngine` (que confirma) y la simulación de «Nueva operación» (#551),
 * que lo ejecuta y deshace para dar el efecto fiscal exacto sin guardar nada.
 */
export async function ejecutarMotor(clienteTx: PoolClient, onProgress?: (done: number, total: number) => void): Promise<FifoRunResult> {
  // Errores de la propia transacción (#703): cualquiera la deja abortada.
  const deLaTransaccion = new WeakSet<object>();
  const client = marcarErrores(clienteTx, deLaTransaccion);
  const result: FifoRunResult = {
    lotsCreated: 0,
    lotsConsumed: 0,
    totalGainEur: 0,
    totalLossEur: 0,
    totalNoComputableEur: 0,
    errors: [],
    warnings: [],
    pendingWithdrawals: 0,
    shortfalls: [],
    comisionesMayores: [],
    operacionesSinPrecio: [],
  };

  // Serializa ejecuciones concurrentes: una segunda llamada a runFifoEngine()
  // espera aquí hasta que la primera haga COMMIT/ROLLBACK, en vez de
  // entrelazar sus DELETE/INSERT sobre las mismas filas.
  await bloquearMotor(client);

  const opciones = await cargarOpciones(client);
  result.deficitCosteCero = opciones.deficitCosteCero;

  await client.query('DELETE FROM fifo_shortfalls');
  await client.query('DELETE FROM fifo_sin_precio');
  await client.query('DELETE FROM fifo_lot_consumptions');
  await client.query('DELETE FROM fifo_lots');
  // La marca de pendiente (#712) se lee antes que las operaciones y se quita al
  // final solo si nadie la ha vuelto a poner (#713): sin bloquear su fila
  // durante el recálculo, que haría esperar a las escrituras.
  const marca = await leerMarca(client);

  const txRes = await client.query(
    `SELECT id, operation_type, timestamp, asset, amount, amount_net,
          cost_asset, cost_amount, price_per_unit,
          fee_asset, fee_amount, included_fee_asset, included_fee_amount,
          wallet_id, destination_wallet_id, destination_pending, perdida_justificada
   FROM transactions
   ORDER BY ${fifoOrderBy()}`
  );

  const transactions: Transaction[] = txRes.rows.map((r: Record<string, unknown>) => ({
    id: r.id as string,
    operation_type: r.operation_type as string,
    timestamp: r.timestamp as Date,
    asset: r.asset as string,
    amount: parseFloat(r.amount as string),
    amount_net: parseFloat(r.amount_net as string),
    cost_asset: r.cost_asset as string | null,
    cost_amount: r.cost_amount != null ? parseFloat(r.cost_amount as string) : null,
    price_per_unit: r.price_per_unit != null ? parseFloat(r.price_per_unit as string) : null,
    fee_asset: r.fee_asset as string | null,
    fee_amount: r.fee_amount != null ? parseFloat(r.fee_amount as string) : null,
    included_fee_asset: (r.included_fee_asset as string | null) ?? null,
    included_fee_amount: r.included_fee_amount != null ? parseFloat(r.included_fee_amount as string) : null,
    wallet_id: r.wallet_id as string,
    destination_wallet_id: r.destination_wallet_id as string | null,
    destination_pending: r.destination_pending as boolean,
    perdida_justificada: r.perdida_justificada === true,
  }));

  // Comisiones enlazadas a su orden (#543): gasto de la compra o venta.
  const enlazadas = await client.query(
    `SELECT linked_tx_id, COALESCE(fee_asset, asset) AS asset, COALESCE(fee_amount, amount) AS amount
     FROM transactions
     WHERE operation_type = 'FEE_EXCHANGE' AND linked_tx_id IS NOT NULL`
  );
  const porOrden = new Map<string, { asset: string; amount: number }[]>();
  for (const r of enlazadas.rows as { linked_tx_id: string; asset: string; amount: string }[]) {
    porOrden.set(r.linked_tx_id, [...(porOrden.get(r.linked_tx_id) ?? []), { asset: r.asset, amount: parseFloat(r.amount) }]);
  }
  for (const tx of transactions) {
    const c = porOrden.get(tx.id);
    if (c) tx.comisiones_enlazadas = c;
  }

  // Depósitos que son la llegada de un traspaso ya movido por su salida (#681):
  // no abren lote, o las unidades contarían dos veces. Se tratan al procesar su
  // salida, que es la que mueve los lotes.
  const emparejados = await cargarDepositosEmparejados(client);
  const txPorId = new Map(transactions.map(t => [t.id, t]));
  const llegadaDe = new Map([...emparejados.values()].map(e => [e.salidaId, e]));

  // Corrige el quirk de timestamp de MARGIN_BORROW de Binance y reordena
  // (ver ordering.ts) con los timestamps ya corregidos.
  reorderTransactions(transactions);

  // Deuda de margen pendiente por activo+wallet: se actualiza a medida que el engine
  // procesa MARGIN_BORROW y MARGIN_REPAY. Permite distinguir principal (NONE) de
  // interés (LOSS) sin depender de qué lote FIFO se consume en cada momento.
  const marginDebt = new Map<string, number>(); // key: `${asset}|${walletId}`

  // Helper para registrar y procesar un MARGIN_BORROW (usado en lookahead y en el bucle normal)
  const processBorrow = async (tx: Transaction) => {
    const key = `${tx.asset}|${tx.wallet_id}`;
    marginDebt.set(key, (marginDebt.get(key) ?? 0) + tx.amount);
    await processTransaction(tx, result, marginDebt, client, opciones);
  };

  const processedIds = new Set<string>();
  // Unas 50 notificaciones como mucho, por grande que sea el historial.
  const pasoAviso = Math.max(1, Math.floor(transactions.length / 50));

  for (let i = 0; i < transactions.length; i++) {
    if (onProgress && i % pasoAviso === 0) onProgress(i, transactions.length);
    const tx = transactions[i];
    if (processedIds.has(tx.id)) continue;
    if (emparejados.has(tx.id)) { processedIds.add(tx.id); continue; }

    try {
      // Lookahead: si este BUY va a gastar más cost_asset del que hay disponible en la wallet,
      // buscamos hacia adelante (ventana 60s) algún MARGIN_BORROW del mismo activo+wallet
      // y lo procesamos primero. Solo se activa ante déficit real → no rompe otros flujos.
      if (
        (tx.operation_type === 'BUY' || tx.operation_type === 'BUY_FIAT' || tx.operation_type === 'BUY_CRYPTO') &&
        tx.cost_asset && tx.cost_asset !== 'EUR' && tx.cost_amount
      ) {
        const openLots = await getOpenLots(tx.cost_asset, tx.wallet_id, client);
        const available = openLots.reduce((sum, l) => sum + l.quantityRemaining, 0);
        if (available < tx.cost_amount) {
          const deadline = tx.timestamp.getTime() + 60_000;
          for (let j = i + 1; j < transactions.length; j++) {
            const fut = transactions[j];
            if (fut.timestamp.getTime() > deadline) break;
            if (
              fut.operation_type === 'MARGIN_BORROW' &&
              fut.asset === tx.cost_asset &&
              fut.wallet_id === tx.wallet_id &&
              !processedIds.has(fut.id)
            ) {
              await processBorrow(fut);
              processedIds.add(fut.id);
            }
          }
        }
      }

      const llegada = llegadaDe.get(tx.id);
      if (tx.operation_type === 'MARGIN_BORROW') {
        await processBorrow(tx);
      } else if (llegada) {
        await processTransferEmparejado(tx, llegada, txPorId.get(llegada.depositoId), result, client, opciones);
      } else {
        await processTransaction(tx, result, marginDebt, client, opciones);
      }
      processedIds.add(tx.id);
    } catch (e) {
      // Un error de la BD (#703) deja la transacción abortada: seguir solo
      // acumularía fallos y el COMMIT final se convertiría en un ROLLBACK
      // silencioso. Se relanza para deshacer el recálculo entero y avisar.
      if (esErrorDeLaTransaccion(e, deLaTransaccion)) {
        // Solo el id y el tipo: sin importes ni activos en el registro.
        console.error(`[FIFO] El recálculo se deshace por un error de la BD en la operación ${tx.id} (${tx.operation_type})`);
        throw e;
      }
      const msg = `Error en tx ${tx.id} (${tx.operation_type} ${tx.asset} @ ${tx.timestamp.toISOString()}): ${(e as Error).message}`;
      result.errors.push(msg);
      processedIds.add(tx.id);
    }
  }
  onProgress?.(transactions.length, transactions.length);

  // Déficits de esta ejecución (#380), en la misma transacción que los lotes.
  await saveShortfalls(result.shortfalls, client);
  // Operaciones valoradas sin precio (#706), para el aviso de Fiscal y del PDF,
  // con el día en la zona de la app, como Fiscal.
  if (result.operacionesSinPrecio.length > 0) cerrarSinPrecio(result, await getAppTimezone(client));
  await guardarSinPrecio(result.operacionesSinPrecio, client);
  // Precio de mercado de los rendimientos que llegaron sin él (#707).
  await guardarPreciosRendimiento(result, client);
  await quitarMarca(client, marca);

  return result;
}

/**
 * Un error rompe el recálculo (#703) si sale de una consulta de la propia
 * transacción, que queda abortada, o si es de conexión. Los de negocio de los
 * handlers, o los de consultas por el pool (caché de precios), solo afectan a
 * su operación.
 */
export function esErrorDeLaTransaccion(e: unknown, deLaTransaccion: WeakSet<object>): boolean {
  if (typeof e !== 'object' || e === null) return false;
  if (deLaTransaccion.has(e)) return true;
  const code = (e as { code?: unknown }).code;
  return typeof code === 'string' && ERRORES_CONEXION.has(code);
}

const ERRORES_CONEXION = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT']);

/** El mismo cliente, pero anotando en `marcados` los errores de sus consultas. */
function marcarErrores(client: PoolClient, marcados: WeakSet<object>): PoolClient {
  return new Proxy(client, {
    get(target, prop) {
      const valor = Reflect.get(target, prop, target) as unknown;
      if (prop !== 'query') return typeof valor === 'function' ? (valor as (...a: unknown[]) => unknown).bind(target) : valor;
      return (...args: unknown[]) => (target.query as (...a: unknown[]) => Promise<unknown>)(...args)
        .catch((e: unknown) => {
          if (typeof e === 'object' && e !== null) marcados.add(e);
          throw e;
        });
    },
  });
}

/**
 * Serializa con cualquier otro recálculo. Se libera al COMMIT o ROLLBACK; tomarlo
 * dos veces en la misma transacción no bloquea.
 */
export async function bloquearMotor(client: PoolClient): Promise<void> {
  await client.query(`SELECT pg_advisory_xact_lock(hashtext(${FIFO_ENGINE_LOCK_KEY}))`);
}

/** Como `bloquearMotor`, pero sin esperar: false si hay un recálculo en curso (#712). */
export async function intentarBloquearMotor(client: PoolClient): Promise<boolean> {
  const { rows } = await client.query<{ libre: boolean }>(`SELECT pg_try_advisory_xact_lock(hashtext(${FIFO_ENGINE_LOCK_KEY})) AS libre`);
  return rows[0].libre;
}

/** El recálculo de `conRecalculo` falló y se deshizo junto con el cambio (#703). */
export class RecalculoFallido extends Error {
  constructor(readonly causa: unknown) {
    super('El recálculo FIFO falló y se deshizo junto con el cambio');
    this.name = 'RecalculoFallido';
  }
}

/**
 * Aplica `cambio` y recalcula el FIFO en la misma transacción (#703): si el
 * recálculo falla, el cambio tampoco se guarda y los lotes quedan como estaban.
 * Para los borrados, que quitan lotes y consumos antes de recalcular. Con
 * `recalcular` en false se confirma el cambio sin tocar el FIFO.
 */
export async function conRecalculo<T>(
  cambio: (client: PoolClient) => Promise<T>,
  recalcular: (valor: T, client: PoolClient) => Promise<boolean> = async () => true,
): Promise<{ valor: T; fifo: FifoRunResult | null }> {
  return db.transaction(async client => {
    // Antes del cambio: así no se cruza con un recálculo en curso que borra los mismos lotes.
    await bloquearMotor(client);
    const valor = await cambio(client);
    if (!(await recalcular(valor, client))) return { valor, fifo: null };
    try {
      return { valor, fifo: await ejecutarMotor(client) };
    } catch (e) {
      throw new RecalculoFallido(e);
    }
  });
}

/**
 * Salida con su depósito emparejado (#681). La parte que no llega y no estaba
 * apuntada como comisión es la comisión de red de la salida, con su efecto
 * fiscal (como en un WITHDRAW). Si a la salida le faltan lotes, el depósito
 * abre lote solo por las unidades que no se pudieron mover, a su precio (el
 * revisado o el de mercado), para que el destino no se quede sin saldo.
 * El traslado ocurre en el instante de la salida: si el depósito figura hasta
 * 1 h antes y en ese hueco se vende en el destino, esa venta queda con déficit.
 */
async function processTransferEmparejado(
  tx: Transaction, llegada: Emparejamiento, deposito: Transaction | undefined,
  result: FifoRunResult, client: PoolClient, opciones: OpcionesMotor,
): Promise<void> {
  const implicita = llegada.comisionImplicita;
  let salida = tx;
  if (implicita > 0) {
    if (!tx.fee_asset || !tx.fee_amount || tx.fee_asset === tx.asset) {
      // Se suma a la comisión registrada en el mismo activo: misma regla fiscal (o «Sumar al coste»).
      salida = { ...tx, amount: tx.amount - implicita, fee_asset: tx.asset, fee_amount: (tx.fee_amount ?? 0) + implicita };
    } else {
      // Comisión registrada en otro activo: la implícita se transmite aparte.
      salida = { ...tx, amount: tx.amount - implicita };
      await processFee({ ...tx, fee_asset: tx.asset, fee_amount: implicita }, result, client);
    }
  }
  const sinMover = await processTransfer(salida, result, client, opciones);
  if (deposito && sinMover > FIFO_DUST_EPSILON) {
    await processIncome({ ...deposito, amount_net: Math.min(sinMover, deposito.amount_net) }, result, client);
  }
}

/** Guarda los déficits en lotes de 500 filas (consultas parametrizadas). */
async function saveShortfalls(shortfalls: readonly FifoShortfall[], client: PoolClient): Promise<void> {
  const CHUNK = 500;
  for (let i = 0; i < shortfalls.length; i += CHUNK) {
    const chunk = shortfalls.slice(i, i + CHUNK);
    const params: unknown[] = [];
    const values = chunk.map(s => {
      params.push(s.txId, s.asset, s.walletId, s.requested, Math.min(s.missing, s.requested), s.efecto ?? 'ninguno');
      const b = params.length - 6;
      return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6})`;
    });
    await client.query(
      `INSERT INTO fifo_shortfalls (transaction_id, asset, wallet_id, requested, missing, efecto_fiscal) VALUES ${values.join(', ')}`,
      params,
    );
  }
}

/** Ajustes que cambian el cálculo, leídos en la misma transacción que el recálculo. */
async function cargarOpciones(client: PoolClient): Promise<OpcionesMotor> {
  const criterio = await client.query(`SELECT value FROM app_config WHERE key = $1`, [COMISION_RED_KEY]);
  const prudente = await client.query(`SELECT value FROM app_config WHERE key = $1`, [DEFICIT_COSTE_CERO_KEY]);
  const externa = await client.query(`SELECT id FROM wallets WHERE name = 'Wallets externas' LIMIT 1`);
  return {
    // Cualquier valor distinto de «coste» cuenta como el criterio por defecto.
    comisionRed: criterio.rows[0]?.value === 'coste' ? 'coste' : 'transmision',
    // Solo «true» la activa: por defecto el resultado no cambia (#709).
    deficitCosteCero: prudente.rows[0]?.value === 'true',
    walletExterna: (externa.rows[0]?.id as string | undefined) ?? null,
  };
}

async function processTransaction(tx: Transaction, result: FifoRunResult, marginDebt: Map<string, number>, client: PoolClient, opciones: OpcionesMotor): Promise<void> {
  switch (tx.operation_type) {
    case 'BUY':
    case 'BUY_FIAT':
    case 'BUY_CRYPTO':
      await processBuy(tx, result, client);
      break;
    case 'MARGIN_BORROW':
      await processIncome(tx, result, client);
      break;
    case 'MARGIN_REPAY':
      await processMarginRepay(tx, result, marginDebt, client);
      break;
    case 'STAKING_REWARD':
    case 'MINING_REWARD':
    case 'LENDING_INTEREST':
    case 'LENDING_INTEREST_LOCKED':
    case 'CASHBACK':
    case 'AIRDROP':
      await processIncome(tx, result, client);
      break;
    case 'FORK':
      await processFork(tx, result, client);
      break;
    case 'SELL':
    case 'SELL_FIAT':
    case 'SELL_CRYPTO':
    case 'GIFT_SENT':
      await processSell(tx, result, client);
      break;
    case 'LOST':
      await processLost(tx, result, client);
      break;
    case 'TRANSFER_INTERNAL':
    case 'WITHDRAW':
      await processTransfer(tx, result, client, opciones);
      break;
    case 'STAKING_LOCK':
    case 'STAKING_UNLOCK':
    case 'LAUNCHPOOL_LOCK':
    case 'LAUNCHPOOL_UNLOCK':
      break; // registrado en historial pero sin movimiento FIFO — los lotes permanecen en su wallet
    case 'FEE':
    case 'FEE_NETWORK':
    case 'FEE_EXCHANGE':
      await processFee(tx, result, client);
      break;
    case 'DEPOSIT_CRYPTO':
      // Abre lote al precio de mercado en la fecha del depósito.
      // No es un evento fiscal de income — el coste de adquisición viene de la wallet origen.
      await processIncome(tx, result, client);
      break;
    case 'DEPOSIT_FIAT':
    case 'WITHDRAW_FIAT':   // Retiro a banco — no hay lote que mover
    case 'IGNORED':
      break;
    default:
      result.errors.push(`Tipo de operación no manejado: ${tx.operation_type} (tx ${tx.id})`);
  }
}
