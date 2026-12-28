import { BUY_TYPES, FEE_TYPES, FIAT_ASSETS, SELL_TYPES } from './operationGroups';

// Papel de cada consumo FIFO en el detalle (#405), a partir del tipo de la
// operación que consume y de su efecto fiscal, sin guardarlo en la base de
// datos. Un retiro o una transferencia mueven el lote sin efecto fiscal
// (traslado) y, si pagan la red con el mismo activo, esa parte es una
// disposición con ganancia o pérdida (comisión de red). Igual en la devolución
// de margen: el principal no tiene efecto, el exceso son intereses y la
// comisión en otro activo es un pago de comisión (#879); en el mismo activo va
// con los intereses. Con el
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
  // Devolución de margen (#879): solo la comisión en otro activo se distingue.
  if (has(SELL_TYPES, operationType) || operationType === 'MARGIN_REPAY') return fee.consumedAsset !== asset;
  return false;
}

/**
 * Qué pasa con el valor de un pago de comisión en un tercer activo (#669): se
 * suma al coste, se resta de lo obtenido o, en una devolución de margen
 * (#879), es una transmisión aparte, como los intereses.
 */
export type FeePaymentEffect = 'coste' | 'obtenido' | 'aparte';

/**
 * Efecto de un pago de comisión, como lo aplica el FIFO: en una adquisición de
 * cripto (comprar cripto, o vender fiat por cripto) se suma al coste de lo
 * recibido; en una transmisión por dinero o por otra cripto (vender cripto, o
 * comprar fiat entregando cripto), se resta de lo obtenido. null si el
 * consumo no es un pago de comisión. La comisión de una devolución de margen
 * no cambia lo devuelto: es una transmisión aparte (#879). Es la misma regla
 * que el papel «comision» del detalle, para que el detalle, Fiscal y el PDF
 * digan lo mismo.
 */
export function feePaymentEffect(operationType: string, asset: string | null, fee: FeeContext): FeePaymentEffect | null {
  if (!isThirdAssetFee(operationType, asset, fee)) return null;
  if (operationType === 'MARGIN_REPAY') return 'aparte';
  const fiat = !!asset && has(FIAT_ASSETS, asset);
  return has(BUY_TYPES, operationType) !== fiat ? 'coste' : 'obtenido';
}

export function consumptionRole(operationType: string, asset: string | null, fiscalEvent: string, fee?: FeeContext): ConsumptionRole {
  const fiscal = fiscalEvent !== 'NONE';
  if (MOVES.has(operationType)) return fiscal ? 'comision_red' : 'traslado';
  if (operationType === 'MARGIN_REPAY') {
    // La comisión de la devolución en otro activo es una transmisión aparte
    // (#879). En el mismo activo que lo devuelto, sus consumos no se distinguen
    // de los de los intereses (los dos se transmiten a valor de mercado): van
    // juntos como intereses de margen, también si no hay intereses.
    if (fiscal && fee && feePaymentEffect(operationType, asset, fee)) return 'comision';
    return fiscal ? 'intereses_margen' : 'devolucion_margen';
  }
  // Sin efecto fiscal sigue siendo una reubicación, también en el activo de la comisión.
  if (!fiscal && DISPOSALS(operationType)) return 'reubicacion';
  if (fee && feePaymentEffect(operationType, asset, fee)) return 'comision';
  if (has(SELL_TYPES, operationType)) return 'venta';
  // Comprar fiat entregando cripto es una venta; comprar cripto con cripto, una permuta.
  if (has(BUY_TYPES, operationType)) return asset && has(FIAT_ASSETS, asset) ? 'venta' : 'permuta';
  if (has(FEE_TYPES, operationType)) return 'comision';
  if (operationType === 'LOST') return 'perdida';
  if (operationType === 'GIFT_SENT') return 'donacion';
  return 'otro';
}
