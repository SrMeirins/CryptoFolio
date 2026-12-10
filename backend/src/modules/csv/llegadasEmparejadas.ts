import { emparejarDepositos, leerMovimientosTraspaso, type MovimientoTraspaso } from '../fifo/depositosEmparejados';
import { ACCOUNT_TO_WALLET } from './binanceAccounts';
import { resolveDestinationWalletId } from './importerTransferDestinations';
import type { PreviewLote } from './lote';
import type { ParsedTransaction } from './types';
import type { DepositReview } from './importerPreview';

// Vista previa (#693): un depósito de cripto que es la llegada de un traspaso ya
// registrado (o que trae este mismo lote) no abre lote en el motor (#681), así que
// no hay nada que pedirle de coste. Se calcula con las mismas reglas del motor
// (emparejarDepositos) sobre lo ya guardado más las filas nuevas.
//
// Solo cuentan las salidas con destino conocido ya en la vista previa: las
// guardadas, y las transferencias internas nuevas con destino fijo. El destino de un retiro nuevo
// se elige después, en la revisión, y hasta entonces no puede emparejarse.

/** Llegada de un traspaso entre wallets propias: no necesita coste. */
export interface LlegadaTraspaso {
  txKey: string;
  timestamp: string;
  asset: string;
  amount: number;
  /** Nombre de la wallet de la que sale; null si no se conoce. */
  origen: string | null;
}

/** Lo que hace falta de una fila del archivo: la de la vista previa o la recién leída. */
export type Nueva = Pick<ParsedTransaction, 'operationType' | 'timestamp' | 'asset' | 'amount' | 'amountNet' | 'feeAmount' | 'account' | 'notes' | 'rawRowHashes'>
  & { isNew?: boolean; destino?: { txHash: string | null } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const claveNueva = (tx: Nueva) => `nueva:${tx.rawRowHashes[0]}`;

/**
 * Movimientos de las filas nuevas del lote que pueden formar un traspaso. Con
 * `destinos` (los de la confirmación, por primera fila) también entran los retiros
 * nuevos con wallet destino elegida; la vista previa no los tiene (límite #693).
 */
export function movimientosNuevos(
  transactions: readonly Nueva[], walletIdByName: Record<string, string>, destinos: Record<string, string> = {},
): MovimientoTraspaso[] {
  const out: MovimientoTraspaso[] = [];
  for (const tx of transactions) {
    if (!tx.isNew || !tx.rawRowHashes[0]) continue;
    const walletId = walletIdByName[ACCOUNT_TO_WALLET[tx.account] ?? tx.account];
    if (!walletId) continue;
    const base = {
      id: claveNueva(tx), timestamp: new Date(tx.timestamp), asset: tx.asset, amount: tx.amount, amount_net: tx.amountNet,
      fee_amount: tx.feeAmount ?? null, wallet_id: walletId, destination_pending: false, tx_hash: tx.destino?.txHash ?? null,
    };
    if (tx.operationType === 'DEPOSIT_CRYPTO') {
      out.push({ ...base, operation_type: 'DEPOSIT_CRYPTO', destination_wallet_id: null });
    } else if (tx.operationType === 'WITHDRAW') {
      // Sin destino resuelto no hay con qué emparejar: queda fuera (límite de la vista previa).
      const dest = destinos[tx.rawRowHashes[0]] ?? destinos[tx.asset]; // como el importador
      if (dest && UUID.test(dest)) out.push({ ...base, operation_type: 'WITHDRAW', destination_wallet_id: dest });
    } else if (tx.operationType === 'TRANSFER_INTERNAL') {
      const dest = resolveDestinationWalletId(tx.notes, tx.account, tx.rawRowHashes[0], new Map(), walletIdByName);
      if (dest) out.push({ ...base, operation_type: 'TRANSFER_INTERNAL', destination_wallet_id: dest });
    }
  }
  return out;
}

/**
 * Quita de la revisión de costes los depósitos emparejados con su salida y los
 * devuelve aparte, con la wallet de origen. Puro: recibe lo ya guardado.
 */
export function separarLlegadas(
  lote: Pick<PreviewLote, 'transactions' | 'depositReviews'>,
  existentes: readonly MovimientoTraspaso[],
  walletIdByName: Record<string, string>,
  nombreWallet: (id: string) => string | null,
): { depositReviews: DepositReview[]; llegadas: LlegadaTraspaso[] } {
  const nuevos = movimientosNuevos(lote.transactions, walletIdByName);
  const movimientos = [...existentes, ...nuevos];
  const porId = new Map(movimientos.map(m => [m.id, m]));
  const pares = emparejarDepositos(movimientos);
  if (pares.size === 0) return { depositReviews: lote.depositReviews, llegadas: [] };

  // La revisión de un depósito nuevo se identifica por su primera fila (txKey); la de uno guardado, por su id.
  const idDe = (txKey: string) => (porId.has(`nueva:${txKey}`) ? `nueva:${txKey}` : txKey);
  const llegadas: LlegadaTraspaso[] = [];
  const depositReviews = lote.depositReviews.filter(d => {
    const par = pares.get(idDe(d.txKey));
    if (!par) return true;
    const salida = porId.get(par.salidaId);
    llegadas.push({
      txKey: d.txKey, timestamp: d.timestamp, asset: d.asset, amount: d.amount,
      origen: salida ? nombreWallet(salida.wallet_id) : null,
    });
    return false;
  });
  return { depositReviews, llegadas };
}

/** Lee lo guardado y aplica `separarLlegadas` al lote. */
export async function sinLlegadasEmparejadas(
  lote: PreviewLote,
  db: { query: (text: string) => Promise<{ rows: Record<string, unknown>[] }> },
): Promise<PreviewLote & { llegadasTraspaso: LlegadaTraspaso[] }> {
  if (!lote.depositReviews.length) return { ...lote, llegadasTraspaso: [] };
  const wallets = (await db.query(`SELECT id::text AS id, name FROM wallets`)).rows as { id: string; name: string }[];
  const walletIdByName = Object.fromEntries(wallets.map(w => [w.name, w.id]));
  const nombres = new Map(wallets.map(w => [w.id, w.name]));
  const existentes = await leerMovimientosTraspaso(db);
  const { depositReviews, llegadas } = separarLlegadas(lote, existentes, walletIdByName, id => nombres.get(id) ?? null);
  return { ...lote, depositReviews, llegadasTraspaso: llegadas };
}

/**
 * Claves de los depósitos que son la llegada de un traspaso, para los controles
 * de la confirmación (#693): el hash de la primera fila si el depósito es nuevo y
 * el id si ya está guardado. Con las filas nuevas de todo el lote y los destinos
 * elegidos en la revisión.
 */
export async function clavesDeLlegadas(
  db: { query: (text: string) => Promise<{ rows: Record<string, unknown>[] }> },
  nuevas: readonly Nueva[], destinos: Record<string, string> = {},
): Promise<Set<string>> {
  const wallets = (await db.query(`SELECT id::text AS id, name FROM wallets`)).rows as { id: string; name: string }[];
  const walletIdByName = Object.fromEntries(wallets.map(w => [w.name, w.id]));
  const movimientos = [...await leerMovimientosTraspaso(db), ...movimientosNuevos(nuevas, walletIdByName, destinos)];
  return new Set([...emparejarDepositos(movimientos).keys()].map(id => id.replace(/^nueva:/, '')));
}
