import type { AjustePrecarga } from '../../modules/fifo/engine';
import type { Transaction } from '../../modules/fifo/constants';
import type { PoolClient } from 'pg';
import { db } from '../../db/client';
import {
  type TransactionFields, resolveFinalAssetAmount, resolveFinalPricePerUnit, precioExplicito,
  resolveCostAsset, resolveFinalCostAmount, isFeeOperation,
  assetExistsInPortfolio, requiresExistingAsset, resolverDestino,
} from './transactionsShared';
import { registrarActivoDelCatalogo, precioDelCatalogo, type ActivoCatalogoElegido } from '../../modules/prices/catalogoCoinGecko';
import { updateTrackingOriginal } from '../../modules/history/importEdits';
import { SQL_SIMBOLO_CONOCIDO } from './busquedaActivoSql';

// Escritura de una operación manual (#551). POST, PUT y la vista previa pasan
// por las mismas dos funciones: `prepararOperacion` valida y resuelve la fila
// (consulta precios por red, fuera de la transacción) y `escribirOperacion` la
// inserta o la actualiza. Así la simulación escribe exactamente lo que se guarda.

export interface FilaManual {
  operationType: string
  timestamp: Date
  asset: string
  amount: number
  amountNet: number
  costAsset: string | null
  costAmount: number | null
  pricePerUnit: number | null
  feeAsset: string | null
  feeAmount: number | null
  walletId: string
  destinationWalletId: string | null
  notes: string | null
  /** undefined: no se envió (al editar se conserva el actual); null: se borra. */
  txHash?: string | null
  /** «Pérdida justificada» (#708), solo en LOST; undefined: no se envió (al editar se conserva). */
  perdidaJustificada?: boolean
}

/** Comisión con importe y sin activo (#679): qué pasó y qué hacer, también en la vista previa. */
export const COMISION_SIN_ACTIVO = 'Falta el activo de la comisión de red: elígelo o deja la comisión a cero';

/** Compras y ventas con EUR: sin importe en euros, el motor les daría coste o ingreso 0 (#551). */
const EXIGEN_IMPORTE_EUR = new Set(['BUY_FIAT', 'SELL_FIAT']);

/** `destinoId`: el destino ya resuelto (resolverDestino); sin él, el que venga en los datos. */
export async function resolverFilaManual(data: TransactionFields, walletId: string, destinoId?: string | null): Promise<FilaManual> {
  const { finalAsset, finalAmount } = resolveFinalAssetAmount(data.operationType, data.asset, data.amount, data.feeAsset, data.feeAmount);
  // Activo elegido en el catálogo (#677): su precio se busca por su id de CoinGecko y sin efectos
  // secundarios. Buscarlo por símbolo daría de alta el símbolo con otra moneda antes de registrarlo.
  const idCatalogo = data.activoCatalogo && finalAsset ? data.activoCatalogo.id : null;
  let pricePerUnit = idCatalogo && data.operationType !== 'FORK' && !precioExplicito(data.operationType, data.pricePerUnit)
    ? await precioDelCatalogo(idCatalogo, new Date(data.timestamp).toISOString().slice(0, 10))
    : await resolveFinalPricePerUnit(data.operationType, data.pricePerUnit, finalAsset, data.timestamp);
  // Sin precio de mercado, una compra o venta con EUR lo deduce del importe (#677: activo nuevo sin cotización).
  const costAsset = resolveCostAsset(data.operationType, data.costAsset);
  if (pricePerUnit === null && costAsset === 'EUR' && data.costAmount && finalAmount) pricePerUnit = data.costAmount / finalAmount;
  return {
    operationType: data.operationType,
    timestamp: new Date(data.timestamp),
    asset: (finalAsset ?? 'OTHER').toString().toUpperCase(),
    amount: finalAmount ?? 0,
    amountNet: data.amountNet ?? finalAmount ?? 0,
    costAsset,
    costAmount: resolveFinalCostAmount(data.operationType, data.costAmount, pricePerUnit, finalAmount),
    pricePerUnit,
    feeAsset: data.feeAsset ?? null,
    feeAmount: data.feeAmount ?? null,
    walletId,
    destinationWalletId: destinoId !== undefined ? destinoId : (data.destinationWalletId ?? null),
    notes: data.notes ?? null,
    txHash: data.txHash,
    perdidaJustificada: data.perdidaJustificada,
  };
}

/** Primer día en que puede haber una operación: Bitcoin nace en enero de 2009 (#720). */
export const FECHA_MINIMA_OPERACION = new Date('2009-01-01T00:00:00.000Z');
/** Margen frente al reloj del cliente: la hora «ahora» del formulario no se rechaza por unos minutos. */
const MARGEN_FUTURO_MS = 5 * 60 * 1000;

/** Símbolos (en mayúsculas) que la app no conoce: ni en asset_metadata ni en ninguna transacción. */
export async function simbolosDesconocidos(simbolos: string[]): Promise<string[]> {
  const lista = [...new Set(simbolos.map(x => x.toUpperCase()))].filter(s => s !== 'EUR');
  // En secuencia (como mucho tres símbolos): una sola conexión del pool por petición.
  const desconocidos: string[] = [];
  for (const s of lista) {
    const { rows } = await db.query<{ conocido: boolean }>(SQL_SIMBOLO_CONOCIDO, [s]);
    if (!rows[0].conocido) desconocidos.push(s);
  }
  return desconocidos;
}

/**
 * Validación del alta y la edición manuales (#720): la fecha entre 2009 y hoy y
 * los activos dentro del catálogo (conocidos por la app o dados de alta con
 * `activoCatalogo`). No se aplica a las importaciones. Devuelve el mensaje de
 * error (400) o null. Una venta sin saldo no se rechaza: hay importaciones
 * parciales legítimas y el aviso persistente lo da el motor (#709).
 */
export async function validarAltaManual(data: TransactionFields): Promise<string | null> {
  const ts = new Date(data.timestamp);
  if (ts < FECHA_MINIMA_OPERACION) return 'La fecha no puede ser anterior al 1 de enero de 2009';
  if (ts.getTime() > Date.now() + MARGEN_FUTURO_MS) return 'La fecha no puede ser futura';
  const { finalAsset } = resolveFinalAssetAmount(data.operationType, data.asset, data.amount, data.feeAsset, data.feeAmount);
  const elegido = data.activoCatalogo && finalAsset ? finalAsset.toUpperCase() : null;
  const simbolos = [finalAsset, data.costAsset, data.feeAsset].filter((a): a is string => !!a);
  const desconocidos = (await simbolosDesconocidos(simbolos)).filter(s => s !== elegido);
  if (desconocidos.length > 0) {
    return `El activo ${desconocidos[0]} no está en el catálogo: elígelo de la lista de activos o búscalo en CoinGecko para darlo de alta`;
  }
  return null;
}

export interface OperacionPreparada {
  fila: FilaManual
  activoCatalogo: ActivoCatalogoElegido | null
}

/**
 * Valida los datos contra la base de datos y resuelve la fila. Devuelve el
 * mensaje de error (400) si no se puede guardar. `editId`: la operación que se
 * edita (una retirada importada puede seguir sin destino).
 */
export async function prepararOperacion(
  data: TransactionFields, editId: string | null, entranEnArchivo: ReadonlySet<string> = new Set(),
): Promise<OperacionPreparada | { error: string }> {
  const { operationType } = data;
  const { finalAsset, finalAmount } = resolveFinalAssetAmount(operationType, data.asset, data.amount, data.feeAsset, data.feeAmount);
  const isFeeOp = isFeeOperation(operationType);
  const isIgnored = operationType === 'IGNORED';

  if (!isIgnored && !isFeeOp && (!finalAsset || !finalAmount)) return { error: 'asset y amount son requeridos para este tipo de operación' };
  if (isFeeOp && !finalAsset) return { error: 'fee_asset es requerido para operaciones de fee' };
  // Comisión sin activo (#679): el motor la ignoraría en silencio. Las filas de comisión usan su activo principal.
  if (!isFeeOp && data.feeAmount && data.feeAmount > 0 && !data.feeAsset) return { error: COMISION_SIN_ACTIVO };

  // `entranEnArchivo`: activos que entran con el propio archivo que se importa (una venta catalogada puede vender lo que compra).
  const existe = async (a: string) => entranEnArchivo.has(a.toUpperCase()) || assetExistsInPortfolio(db, a);
  if (finalAsset && requiresExistingAsset(operationType) && !(await existe(finalAsset))) {
    return { error: `El activo ${finalAsset.toUpperCase()} no existe en tu cartera` };
  }
  // En una compra con cripto sale el activo entregado: también debe existir (#551).
  if (operationType === 'BUY_CRYPTO' && data.costAsset && !(await existe(data.costAsset))) {
    return { error: `El activo ${data.costAsset.toUpperCase()} no existe en tu cartera` };
  }

  let walletId = data.wallet_id ?? null;
  if (!walletId && isIgnored) {
    const fallback = await db.query('SELECT id FROM wallets WHERE is_system = TRUE LIMIT 1');
    walletId = fallback.rows[0]?.id ?? null;
  }
  if (!walletId) return { error: 'wallet_id es requerido' };
  const wallet = await db.query('SELECT id FROM wallets WHERE id = $1', [walletId]);
  if (wallet.rows.length === 0) return { error: 'wallet_id no existe' };

  // Destino (#676): obligatorio en transferencias y en retiradas nuevas, existente y distinto del origen.
  const destino = await resolverDestino(db, data, walletId, editId === null);
  if ('error' in destino) return { error: destino.error };

  const fila = await resolverFilaManual(data, walletId, destino.id);
  if (EXIGEN_IMPORTE_EUR.has(operationType) && fila.costAmount === null) {
    return { error: 'Falta el importe en euros: sin precio del día, escribe cuánto pagaste o recibiste' };
  }
  return { fila, activoCatalogo: data.activoCatalogo && finalAsset ? data.activoCatalogo : null };
}

/** Cliente mínimo para escribir: el `db` de la app o un cliente de transacción. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/** Una retirada sin wallet de destino queda pendiente de destino (#680): así sale en el aviso. */
function pendienteDeDestino(f: FilaManual): boolean {
  return f.operationType === 'WITHDRAW' && !f.destinationWalletId;
}

async function insertarFilaManual(q: Queryable, f: FilaManual): Promise<string> {
  const { rows } = await q.query(
    `INSERT INTO transactions (
       operation_type, timestamp, asset, amount, amount_net,
       cost_asset, cost_amount, price_per_unit,
       fee_asset, fee_amount,
       wallet_id, destination_wallet_id, destination_pending, account, notes, manually_added, tx_hash,
       perdida_justificada
     ) VALUES (
       $1::operation_type, $2, $3, $4, $5,
       $6, $7, $8,
       $9, $10,
       $11, $12, $15, 'Manual', $13, true, $14,
       $16::boolean AND $1::operation_type = 'LOST'
     ) RETURNING id`,
    [
      f.operationType, f.timestamp, f.asset, f.amount, f.amountNet,
      f.costAsset, f.costAmount, f.pricePerUnit,
      f.feeAsset, f.feeAmount,
      f.walletId, f.destinationWalletId, f.notes, f.txHash ?? null, pendienteDeDestino(f),
      f.perdidaJustificada === true,
    ],
  );
  return rows[0].id as string;
}

/**
 * Actualiza la fila `id`. Con destino, o si deja de ser una retirada, deja de
 * estar pendiente de destino (como al asignarlo desde Historial); una retirada
 * sin destino queda pendiente (#680).
 */
async function actualizarFilaManual(q: Queryable, id: string, f: FilaManual): Promise<void> {
  await q.query(
    `UPDATE transactions SET
       operation_type = $1::operation_type, timestamp = $2, asset = $3, amount = $4, amount_net = $5,
       cost_asset = $6, cost_amount = $7, price_per_unit = $8, fee_asset = $9, fee_amount = $10,
       wallet_id = $11, destination_wallet_id = $12, notes = $13,
       destination_pending = $15::boolean,
       -- «Pérdida justificada» (#708) solo vale en una pérdida: si deja de serlo, se quita;
       -- sin enviarla, se conserva solo si la fila ya era una pérdida.
       perdida_justificada = COALESCE($18::boolean, perdida_justificada AND operation_type = 'LOST') AND $1::operation_type = 'LOST',
       tx_hash = CASE WHEN $16::boolean THEN $17 ELSE tx_hash END,
       updated_at = NOW()
     WHERE id = $14`,
    [f.operationType, f.timestamp, f.asset, f.amount, f.amountNet, f.costAsset, f.costAmount, f.pricePerUnit,
      f.feeAsset, f.feeAmount, f.walletId, f.destinationWalletId, f.notes, id,
      pendienteDeDestino(f), f.txHash !== undefined, f.txHash ?? null, f.perdidaJustificada ?? null],
  );
}

/**
 * Escribe la operación con el cliente de una transacción: registra el activo del
 * catálogo (#677) y la inserta, o la actualiza conservando el original de una
 * importada (#378). Devuelve el id (null si la que se edita no existe) y si el id
 * de CoinGecko elegido quedó escrito (para reflejarlo en memoria tras confirmar).
 * Puede lanzar ActivoEnConflicto.
 */
export async function escribirOperacion(client: PoolClient, op: OperacionPreparada, editId: string | null): Promise<{ id: string | null; idCatalogoEscrito: boolean }> {
  const idCatalogoEscrito = op.activoCatalogo ? await registrarActivoDelCatalogo(client, op.fila.asset, op.activoCatalogo) : false;
  if (editId === null) return { id: await insertarFilaManual(client, op.fila), idCatalogoEscrito };
  const found = await updateTrackingOriginal(client, editId, () => actualizarFilaManual(client, editId, op.fila));
  return { id: found ? editId : null, idCatalogoEscrito };
}

/**
 * La fila aplicada a las operaciones de la precarga del motor (#737): nueva, o
 * en lugar de la que se edita. Así sus precios se piden antes de simular.
 */
export function ajustePrecargaDeFila(fila: FilaManual, editId: string | null): AjustePrecarga {
  return transactions => {
    const original = editId === null ? undefined : transactions.find(t => t.id === editId);
    const tx: Transaction = {
      ...(original ?? { included_fee_asset: null, included_fee_amount: null }),
      id: editId ?? 'vista-previa',
      operation_type: fila.operationType,
      timestamp: fila.timestamp,
      asset: fila.asset,
      amount: fila.amount,
      amount_net: fila.amountNet,
      cost_asset: fila.costAsset,
      cost_amount: fila.costAmount,
      price_per_unit: fila.pricePerUnit,
      fee_asset: fila.feeAsset,
      fee_amount: fila.feeAmount,
      wallet_id: fila.walletId,
      destination_wallet_id: fila.destinationWalletId,
      destination_pending: original?.destination_pending ?? false,
      perdida_justificada: fila.perdidaJustificada ?? original?.perdida_justificada ?? false,
    };
    if (original) transactions.splice(transactions.indexOf(original), 1, tx);
    else transactions.push(tx);
  };
}
