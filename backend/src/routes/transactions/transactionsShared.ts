import { z } from 'zod';
import { Response } from 'express';
import { SQL_ACTIVO_EN_CARTERA } from './busquedaActivoSql';
import { getHistoricalPriceEur } from '../../modules/prices/binance';
import { OPS_RENTA_ESPECIE } from '../../modules/fiscal/clasificacionRentas';
import { runFifoEngine, RecalculoFallido } from '../../modules/fifo/engine';
import { MAX_LENGTH_LONG, MAX_LENGTH_SHORT } from '../../modules/validation/textLength';
import { DB_OPERATION_TYPES } from '../../modules/history/operationGroups';
import { activoCatalogoSchema } from '../../modules/prices/catalogoCoinGecko';
import { textoComisionMayor } from '../../modules/fifo/comisionMayor';
import { textoSinPrecio } from '../../modules/fifo/sinPrecio';

// Errores de validación comunes (#385): una sola implementación.
export { zodErrorMessage, sendZodError } from '../../modules/validation/zodErrors';

// Campos de entrada de una transacción manual (POST /manual y PUT /:id).
// Los campos numéricos se coaccionan con z.coerce.number() para aceptar tanto
// number como string numérico, pero RECHAZAN cualquier valor no numérico en
// vez de convertirlo silenciosamente a 0 (bug detectado en auditoría).
// Id de wallet opcional: «» del formulario equivale a sin valor (#378).
const optionalWalletId = z.preprocess(v => (v === '' ? null : v), z.uuid('debe ser un UUID válido').nullish());

// Símbolo de activo (#551): letras, cifras y . _ - , como en el resto de la API.
const assetSymbol = (name: string) => z.string()
  .max(MAX_LENGTH_SHORT, `${name} no puede superar ${MAX_LENGTH_SHORT} caracteres`)
  .regex(/^[A-Za-z0-9._-]*$/, `${name} no es un símbolo válido`)
  // En mayúsculas desde el límite: los símbolos se guardan y se consultan así.
  .transform(v => v.toUpperCase());

export const transactionFieldsSchema = z.object({
  operationType:        z.enum(DB_OPERATION_TYPES, { error: 'tipo de operación no válido' }),
  asset:                assetSymbol('asset').nullish(),
  amount:               z.coerce.number().positive('amount debe ser mayor que 0').nullish(),
  amountNet:            z.coerce.number().nullish(),
  costAsset:            assetSymbol('costAsset').nullish(),
  costAmount:           z.coerce.number().nonnegative('costAmount no puede ser negativo').nullish(),
  pricePerUnit:         z.coerce.number().nonnegative('pricePerUnit no puede ser negativo').nullish(),
  feeAsset:             assetSymbol('feeAsset').nullish(),
  feeAmount:            z.coerce.number().nonnegative('feeAmount no puede ser negativo').nullish(),
  wallet_id:            optionalWalletId,
  destinationWalletId:  optionalWalletId,
  // Retirada a una wallet que no está en la app (#676): el destino es la wallet de sistema «Wallets externas».
  destinoExterno:       z.boolean().optional(),
  // Activo nuevo elegido en el catálogo de CoinGecko (#677): se registra al guardar, nunca antes.
  activoCatalogo:       activoCatalogoSchema.optional(),
  timestamp:            z.string().min(1, 'timestamp es requerido')
    .refine(v => !Number.isNaN(new Date(v).getTime()), 'timestamp no es una fecha válida'),
  // Hash de la transacción en la cadena (#551): la columna admite 128 caracteres.
  txHash:               z.preprocess(v => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(128, 'txHash no puede superar 128 caracteres').regex(/^[A-Za-z0-9._:+/=-]+$/, 'txHash tiene caracteres no válidos').nullish()),
  notes:                z.string().max(MAX_LENGTH_LONG, `notes no puede superar ${MAX_LENGTH_LONG} caracteres`).nullish(),
  // «Pérdida justificada» (#708): solo vale en una pérdida (LOST); sin enviar, al editar se conserva.
  perdidaJustificada:   z.boolean({ error: 'perdidaJustificada debe ser true o false' }).optional(),
});

// PUT /:id exige wallet_id igual que antes.
export const transactionUpdateSchema = transactionFieldsSchema.extend({
  wallet_id: z.uuid({ error: iss => (iss.input === undefined ? 'wallet_id es requerido' : 'debe ser un UUID válido') }),
});

/** Id de transacción en la ruta (#378): 400 en vez de un error de Postgres. */
export const transactionIdSchema = z.uuid('id de transacción no válido');

export type TransactionFields = z.infer<typeof transactionFieldsSchema>;

// Ops que no generan precio histórico (coste 0 por ley)
export const ZERO_COST_OPS = new Set(['FORK']);
// Ops que consumen lotes (para preview)
export const CONSUME_OPS = new Set(['SELL', 'SELL_FIAT', 'SELL_CRYPTO', 'GIFT_SENT', 'LOST', 'FEE_NETWORK', 'FEE_EXCHANGE']);
// Ops que crean lotes
export const OPEN_LOT_OPS = new Set(['BUY', 'BUY_FIAT', 'BUY_CRYPTO', 'AIRDROP', 'DEPOSIT_CRYPTO', 'FORK', 'STAKING_REWARD', 'MINING_REWARD', 'LENDING_INTEREST', 'LENDING_INTEREST_LOCKED', 'CASHBACK']);

export function isFeeOperation(operationType: string): boolean {
  return operationType === 'FEE_NETWORK' || operationType === 'FEE_EXCHANGE';
}

// FEE ops usan fee_asset/fee_amount como campo principal en vez de asset/amount.
export function resolveFinalAssetAmount(
  operationType: string,
  asset: string | null | undefined,
  amount: number | null | undefined,
  feeAsset: string | null | undefined,
  feeAmount: number | null | undefined,
): { finalAsset: string | null | undefined; finalAmount: number | null | undefined } {
  const feeOp = isFeeOperation(operationType);
  return {
    finalAsset:  feeOp ? (feeAsset  ?? asset)  : asset,
    finalAmount: feeOp ? (feeAmount ?? amount) : amount,
  };
}

/**
 * Si el precio indicado se respeta tal cual. En un rendimiento, 0 es un precio
 * real (airdrop sin valor, #707); en el resto, 0 equivale a no indicarlo.
 */
export function precioExplicito(operationType: string, pricePerUnit: number | null | undefined): boolean {
  if (pricePerUnit == null) return false;
  return pricePerUnit > 0 || (pricePerUnit === 0 && OPS_RENTA_ESPECIE.includes(operationType));
}

// Precio histórico por unidad: FORK = 0 por ley AEAT; si no viene explícito,
// se resuelve contra el histórico de Binance/CoinGecko (sin bloquear si falla).
export async function resolveFinalPricePerUnit(
  operationType: string,
  pricePerUnit: number | null | undefined,
  finalAsset: string | null | undefined,
  timestamp: string,
): Promise<number | null> {
  if (operationType === 'FORK') return 0;
  if (precioExplicito(operationType, pricePerUnit)) return pricePerUnit as number;
  if (!finalAsset) return null;
  try {
    // 0 es «sin precio» en las fuentes: se guarda null, no un precio cero (#677).
    const p = await getHistoricalPriceEur(finalAsset, new Date(timestamp));
    return p !== null && p > 0 ? p : null;
  } catch {
    return null;
  }
}

// costAsset: solo EUR por defecto en operaciones fiat. Crypto ops tienen su propio asset.
export function resolveCostAsset(operationType: string, costAsset: string | null | undefined): string | null {
  return costAsset ?? (
    ['BUY_FIAT', 'SELL_FIAT', 'DEPOSIT_FIAT', 'WITHDRAW_FIAT'].includes(operationType) ? 'EUR' : null
  );
}

// costAmount: FORK = 0 por ley; si no viene explícito, se infiere de
// amount × pricePerUnit cuando ambos están disponibles.
export function resolveFinalCostAmount(
  operationType: string,
  costAmount: number | null | undefined,
  finalPricePerUnit: number | null,
  finalAmount: number | null | undefined,
): number | null {
  if (operationType === 'FORK') return 0;
  if (costAmount) return costAmount;
  if (finalPricePerUnit && finalAmount) return finalAmount * finalPricePerUnit;
  return null;
}

// Tras escribir una transacción manual (alta, edición, restauración), el
// motor FIFO se recalcula de forma síncrona para devolver el resultado al
// cliente. La escritura ya se confirmó: si el recálculo se deshace (#703), la
// respuesta es success:false con un aviso de que la operación se guardó pero
// falta recalcular, sin el mensaje crudo del motor (puede incluir detalles
// internos). Sigue siendo un 200: la escritura no falló y no se debe repetir.
export const AVISO_GUARDADA_SIN_FIFO = 'La operación se guardó, pero no se pudo recalcular el FIFO. Ejecútalo en Ajustes, Datos, Mantenimiento.';

/**
 * `txId`: la operación que se acaba de guardar. Si su comisión supera lo cobrado
 * (#704) o se valoró sin precio (#706), `avisos` trae el texto para mostrarlo al guardar.
 */
export async function respondWithFifoRecalc(res: Response, context: string, txId?: string): Promise<void> {
  try {
    const fifoResult = await runFifoEngine();
    const avisos = txId
      ? [
        ...(fifoResult.comisionesMayores ?? []).filter(c => c.txId === txId).map(textoComisionMayor),
        // Valorada sin precio de mercado (#706).
        ...(fifoResult.operacionesSinPrecio ?? []).filter(o => o.txId === txId).map(textoSinPrecio),
      ]
      : [];
    res.json({ success: true, fifo: fifoResult, avisos });
  } catch (err) {
    registrarFalloFifo(context, err);
    res.json({ success: false, fifo: null, fifoError: AVISO_GUARDADA_SIN_FIFO });
  }
}

/** El detalle del fallo del motor va al registro, nunca a la respuesta. */
export function registrarFalloFifo(context: string, err: unknown): void {
  const causa = err instanceof RecalculoFallido ? err.causa : err;
  const detail = causa instanceof Error ? causa.stack ?? causa.message : causa;
  console.error(`[ERROR] ${context}:`, detail);
}

/**
 * Un activo «existe» si ya aparece en alguna transacción (#551). Se exige al
 * sacarlo de una wallet (venta, regalo, pérdida, comisión, transferencia): un
 * símbolo mal escrito no puede salir de donde nunca estuvo.
 */
export async function assetExistsInPortfolio(
  db: { query: (text: string, params?: unknown[]) => Promise<{ rows: unknown[] }> },
  asset: string,
): Promise<boolean> {
  const { rows } = await db.query(SQL_ACTIVO_EN_CARTERA, [asset]);
  return (rows[0] as { existe: boolean }).existe;
}

/** Ops que sacan el activo de una wallet y por tanto exigen que exista (#551, #676). */
export function requiresExistingAsset(operationType: string): boolean {
  return CONSUME_OPS.has(operationType) || operationType === 'TRANSFER_INTERNAL' || operationType === 'WITHDRAW';
}

/** Nombre de la wallet de sistema de los destinos no registrados (como en los importadores). */
export const WALLET_EXTERNA = 'Wallets externas';

/**
 * Wallet de destino de una operación (#676): la indicada, o «Wallets externas»
 * si se pidió un destino externo. Debe existir y no ser la de origen. En una
 * transferencia interna es obligatoria; en una retirada nueva también
 * (`exigirEnRetirada`); al editar una retirada importada puede seguir pendiente.
 */
export async function resolverDestino(
  db: { query: (text: string, params?: unknown[]) => Promise<{ rows: { id: string }[] }> },
  data: Pick<TransactionFields, 'operationType' | 'destinationWalletId' | 'destinoExterno'>,
  walletId: string,
  exigirEnRetirada: boolean,
): Promise<{ id: string | null } | { error: string }> {
  let id = data.destinationWalletId ?? null;
  if (data.destinoExterno) {
    const ext = await db.query('SELECT id FROM wallets WHERE name = $1 AND is_system = TRUE LIMIT 1', [WALLET_EXTERNA]);
    id = ext.rows[0]?.id ?? null;
    if (!id) return { error: 'No se encuentra la wallet de destinos externos' };
  }
  const exigido = data.operationType === 'TRANSFER_INTERNAL' || (exigirEnRetirada && data.operationType === 'WITHDRAW');
  if (!id) return exigido ? { error: 'Falta la wallet de destino' } : { id: null };
  if (id === walletId) return { error: 'La wallet de origen y la de destino no pueden ser la misma' };
  const existe = await db.query('SELECT id FROM wallets WHERE id = $1', [id]);
  if (existe.rows.length === 0) return { error: 'La wallet de destino no existe' };
  return { id };
}
