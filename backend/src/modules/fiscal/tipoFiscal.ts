import { FIAT_ASSETS } from '../history/operationGroups';
import type { FeePaymentEffect } from '../history/consumptionRole';

// Rótulo del tipo de operación en las exportaciones fiscales (#669), el mismo
// que la tabla de Operaciones de la pantalla (frontend/src/utils/fiscalTable.ts):
// así el PDF, el CSV y el Excel no muestran el tipo interno (SELL, BUY...).

const ROTULOS: Record<string, string> = {
  SELL: 'Venta', BUY: 'Permuta', FEE_EXCHANGE: 'Comisión', FEE_NETWORK: 'Comisión', FEE: 'Comisión',
  WITHDRAW: 'Comisión', TRANSFER_INTERNAL: 'Comisión', LOST: 'Pérdida', GIFT_SENT: 'Donación', MARGIN_REPAY: 'Margen',
};

const TRADES = new Set(['BUY', 'BUY_FIAT', 'BUY_CRYPTO', 'SELL', 'SELL_FIAT', 'SELL_CRYPTO']);

export const ROTULO_PAGO_COMISION = 'Pago de comisión';

/** Qué pasa con el valor de un pago de comisión, con el texto del detalle del Historial (#556). */
export const NOTA_PAGO_COMISION: Record<FeePaymentEffect, string> = {
  coste: 'su valor ya se suma al coste',
  obtenido: 'se resta de lo obtenido',
  aparte: 'es una transmisión aparte de lo devuelto',
};

/**
 * En compras y ventas manda lo que se recibe (#488): dinero de curso legal es
 * una venta; otra moneda virtual, una permuta. El BNB que paga la comisión de
 * una compra o venta es un pago de comisión (#669).
 */
export function rotuloTipoFiscal(e: { tipo: string; activoRecibido: string | null; pagoComision: FeePaymentEffect | null }): string {
  if (e.pagoComision) return ROTULO_PAGO_COMISION;
  if (TRADES.has(e.tipo) && e.activoRecibido) {
    return (FIAT_ASSETS as readonly string[]).includes(e.activoRecibido.toUpperCase()) ? 'Venta' : 'Permuta';
  }
  return ROTULOS[e.tipo] ?? e.tipo;
}
