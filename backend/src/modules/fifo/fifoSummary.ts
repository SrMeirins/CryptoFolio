// Resumen del estado FIFO (#454) para comparar antes y después de recalcular:
// lotes (y cuántos siguen abiertos), consumos, faltantes, operaciones valoradas
// sin precio (#706) y plusvalía neta económica (con las pérdidas no
// computables, #708: puede no coincidir con el neto de Fiscal).

import { redondearEur } from '../../utils/redondeo';

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

export interface FifoSummary { lots: number; openLots: number; consumptions: number; shortfalls: number; sinPrecio: number; netGainEur: number }

export async function fifoSummary(client: Queryable): Promise<FifoSummary> {
  const { rows } = await client.query(
    `SELECT (SELECT COUNT(*) FROM fifo_lots)                                  AS lots,
            (SELECT COUNT(*) FROM fifo_lots WHERE NOT is_closed)              AS open_lots,
            (SELECT COUNT(*) FROM fifo_lot_consumptions)                      AS consumptions,
            (SELECT COUNT(*) FROM fifo_shortfalls)                            AS shortfalls,
            (SELECT COUNT(DISTINCT transaction_id) FROM fifo_sin_precio)      AS sin_precio,
            (SELECT COALESCE(SUM(gain_loss_eur), 0) FROM fifo_lot_consumptions) AS net_gain`,
  );
  const r = rows[0];
  return {
    lots: Number(r.lots), openLots: Number(r.open_lots), consumptions: Number(r.consumptions),
    shortfalls: Number(r.shortfalls), sinPrecio: Number(r.sin_precio), netGainEur: redondearEur(Number(r.net_gain)),
  };
}

/** Diferencia campo a campo (después menos antes). */
export function summaryDiff(before: FifoSummary, after: FifoSummary): FifoSummary {
  return {
    lots: after.lots - before.lots,
    openLots: after.openLots - before.openLots,
    consumptions: after.consumptions - before.consumptions,
    shortfalls: after.shortfalls - before.shortfalls,
    sinPrecio: after.sinPrecio - before.sinPrecio,
    netGainEur: redondearEur(after.netGainEur - before.netGainEur),
  };
}
