import { BUY_TYPES, FEE_TYPES, FIAT_ASSETS, SELL_TYPES } from './operationGroups';

// Papel de cada consumo FIFO en el detalle (#405), a partir del tipo de la
// operación que consume y de su efecto fiscal, sin guardarlo en la base de
// datos. Un retiro o una transferencia mueven el lote sin efecto fiscal
// (traslado) y, si pagan la red con el mismo activo, esa parte es una
// disposición con ganancia o pérdida (comisión de red). Igual en la devolución
// de margen: el principal no tiene efecto y el exceso son intereses. Con el
// FIFO global (#476), una transmisión que consume un lote de otra wallet
// reubica la misma cantidad desde la suya: ese consumo sin efecto es una
// reubicación.

export const CONSUMPTION_ROLES = [
  'traslado', 'comision_red', 'venta', 'permuta', 'comision', 'perdida', 'donacion',
  'devolucion_margen', 'intereses_margen', 'reubicacion', 'otro',
] as const;
export type ConsumptionRole = typeof CONSUMPTION_ROLES[number];

const MOVES = new Set(['WITHDRAW', 'TRANSFER_INTERNAL', 'STAKING_LOCK', 'STAKING_UNLOCK', 'LAUNCHPOOL_LOCK', 'LAUNCHPOOL_UNLOCK']);
const has = (list: readonly string[], v: string) => list.includes(v);
/** Operaciones que transmiten y, por tanto, pueden reubicar lotes (#476). */
const DISPOSALS = (v: string) => has(SELL_TYPES, v) || has(BUY_TYPES, v) || has(FEE_TYPES, v) || v === 'LOST' || v === 'GIFT_SENT';

/**
 * Comisión de una compra o venta pagada en un tercer activo (BNB al vender XRP
 * por EUR, #556): lo consumido es el activo de la comisión y no el que entrega
 * el par (el de coste en una compra, el de la fila en una venta). Una comisión
 * en el propio activo del par no se consume aparte.
 */
export interface FeeContext { consumedAsset: string; feeAsset: string | null; costAsset: string | null }

function isThirdAssetFee(operationType: string, asset: string | null, fee: FeeContext): boolean {
  if (!fee.feeAsset || fee.consumedAsset !== fee.feeAsset) return false;
  if (has(BUY_TYPES, operationType)) return fee.consumedAsset !== fee.costAsset;
  if (has(SELL_TYPES, operationType)) return fee.consumedAsset !== asset;
  return false;
}

export function consumptionRole(operationType: string, asset: string | null, fiscalEvent: string, fee?: FeeContext): ConsumptionRole {
  const fiscal = fiscalEvent !== 'NONE';
  if (MOVES.has(operationType)) return fiscal ? 'comision_red' : 'traslado';
  if (operationType === 'MARGIN_REPAY') return fiscal ? 'intereses_margen' : 'devolucion_margen';
  // Sin efecto fiscal sigue siendo una reubicación, también en el activo de la comisión.
  if (!fiscal && DISPOSALS(operationType)) return 'reubicacion';
  if (fee && isThirdAssetFee(operationType, asset, fee)) return 'comision';
  if (has(SELL_TYPES, operationType)) return 'venta';
  // Comprar fiat entregando cripto es una venta; comprar cripto con cripto, una permuta.
  if (has(BUY_TYPES, operationType)) return asset && has(FIAT_ASSETS, asset) ? 'venta' : 'permuta';
  if (has(FEE_TYPES, operationType)) return 'comision';
  if (operationType === 'LOST') return 'perdida';
  if (operationType === 'GIFT_SENT') return 'donacion';
  return 'otro';
}
