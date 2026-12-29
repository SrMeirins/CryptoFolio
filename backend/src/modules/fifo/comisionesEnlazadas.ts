import type { FifoRunResult, Transaction } from './constants';
import { precioTransmision } from './valoracion';
import type { FuentePrecios } from './preciosMotor';

/**
 * Valor en EUR de las comisiones de una orden pagadas en otra moneda (#543),
 * al precio del momento de la operación. Es gasto de la compra (se suma al
 * coste) o de la venta (se resta de lo obtenido); el activo de la comisión se
 * consume aparte, en su propia fila FEE_EXCHANGE, con el mismo precio. Sin
 * precio, esa comisión vale 0 y la operación queda anotada (#706).
 */
export async function valorComisionesEnlazadas(
  tx: Pick<Transaction, 'id' | 'comisiones_enlazadas' | 'timestamp'>, result: FifoRunResult, precios: FuentePrecios,
): Promise<number> {
  let total = 0;
  for (const c of tx.comisiones_enlazadas ?? []) {
    if (!(c.amount > 0)) continue;
    total += c.amount * (await precioTransmision(c.asset, tx, result, precios)).precio;
  }
  return total;
}
