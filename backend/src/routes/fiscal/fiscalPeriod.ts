import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../db/client';
import { parseYear, sendZodError } from './fiscalShared';
import { getAppTimezone } from '../../modules/time/appTimezone';
import { clampDay } from '../../modules/time/localTime';

// Neto patrimonial de un ejercicio hasta una fecha (#297), para comparar el
// año en curso con el mismo periodo del anterior («2025 a estas alturas»).
// La fecha es un día de Madrid (MM-DD) y se incluye completo.
const router = Router();

const querySchema = z.strictObject({
  hasta: z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'formato MM-DD'),
});

// GET /api/fiscal/:year/neto-hasta?hasta=MM-DD
router.get('/:year/neto-hasta', async (req: Request, res: Response) => {
  const tz = await getAppTimezone(db);
  const year = parseYear(req.params.year);
  if (!year) return res.status(400).json({ error: 'Año inválido' });
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) return sendZodError(res, parsed.error);

  const [month, rawDay] = parsed.data.hasta.split('-').map(Number);
  const day = clampDay(year, month, rawDay);
  const hasta = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  const r = await db.query(`
    SELECT
      COALESCE(SUM(CASE WHEN flc.gain_loss_eur > 0 THEN flc.gain_loss_eur ELSE 0 END) FILTER (WHERE flc.fiscal_event_type <> 'NO_COMPUTABLE'), 0) AS ganancias,
      COALESCE(SUM(CASE WHEN flc.gain_loss_eur < 0 THEN flc.gain_loss_eur ELSE 0 END) FILTER (WHERE flc.fiscal_event_type <> 'NO_COMPUTABLE'), 0) AS perdidas,
      COALESCE(SUM(flc.gain_loss_eur) FILTER (WHERE flc.fiscal_event_type <> 'NO_COMPUTABLE'), 0) AS neto,
      COUNT(DISTINCT (flc.consuming_transaction_id, fl.asset)) AS operaciones
    FROM fifo_lot_consumptions flc
    JOIN fifo_lots fl ON fl.id = flc.lot_id
    WHERE EXTRACT(YEAR FROM flc.consumed_at AT TIME ZONE $3) = $1
      AND (flc.consumed_at AT TIME ZONE $3)::date <= $2::date
      AND flc.fiscal_event_type IN ('GAIN', 'LOSS', 'NO_COMPUTABLE')
  `, [year, hasta, tz]);

  res.json({
    year,
    hasta,
    ganancias:   parseFloat(r.rows[0].ganancias),
    perdidas:    parseFloat(r.rows[0].perdidas),
    neto:        parseFloat(r.rows[0].neto),
    operaciones: parseInt(r.rows[0].operaciones, 10),
  });
});

export default router;
