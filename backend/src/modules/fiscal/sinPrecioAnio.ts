import { db } from '../../db/client';
import { OPS_RENTA_ESPECIE } from './clasificacionRentas';

// Operaciones valoradas sin precio que afectan a un ejercicio (#706): las del
// propio año y las adquisiciones sin precio (lote a coste 0) cuyas unidades se
// transmiten ese año, también si pasaron antes por otras wallets (cadena de
// lotes de origen), y los rendimientos sin precio en la transacción (#707). Fiscal y el PDF avisan con su recuento.

export interface OperacionSinPrecioAnio {
  id: string;
  /** Día de la operación en la zona de la app, AAAA-MM-DD. */
  fecha: string;
  tipo: string;
  /** Activos que se valoraron sin precio en la operación. */
  activos: string[];
}

export async function operacionesSinPrecioAnio(year: number, tz: string): Promise<OperacionSinPrecioAnio[]> {
  const { rows } = await db.query(`
    WITH RECURSIVE cadena AS (
      SELECT l.id, l.origin_lot_id, l.open_transaction_id
      FROM fifo_lot_consumptions c
      JOIN fifo_lots l ON l.id = c.lot_id
      WHERE c.fiscal_event_type <> 'NONE'
        AND EXTRACT(YEAR FROM c.consumed_at AT TIME ZONE $2) = $1
      UNION
      SELECT o.id, o.origin_lot_id, o.open_transaction_id
      FROM fifo_lots o
      JOIN cadena ON o.id = cadena.origin_lot_id
    )
    , sin_precio AS (
      SELECT transaction_id, asset FROM fifo_sin_precio
      UNION
      -- Rendimientos sin precio en la transacción (#707), también antes del primer recálculo.
      SELECT id, asset FROM transactions WHERE operation_type = ANY($3) AND price_per_unit IS NULL
    )
    SELECT t.id, to_char(t.timestamp AT TIME ZONE $2, 'YYYY-MM-DD') AS fecha, t.operation_type,
           array_agg(DISTINCT s.asset ORDER BY s.asset) AS activos
    FROM sin_precio s
    JOIN transactions t ON t.id = s.transaction_id
    WHERE EXTRACT(YEAR FROM t.timestamp AT TIME ZONE $2) = $1
       OR s.transaction_id IN (SELECT open_transaction_id FROM cadena)
    GROUP BY t.id, t.timestamp, t.operation_type
    ORDER BY t.timestamp, t.id
  `, [year, tz, OPS_RENTA_ESPECIE]);
  return rows.map((r: { id: string; fecha: string; operation_type: string; activos: string[] }) => ({
    id: r.id, fecha: r.fecha, tipo: r.operation_type, activos: r.activos,
  }));
}
