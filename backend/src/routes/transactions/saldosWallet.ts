import { Router, Request, Response } from 'express';
import { db } from '../../db/client';

// ── GET /api/v1/saldos-wallet ──────────────────────────────────────────────
// Saldo por activo y wallet (#551), de una vez, para el selector de activo de
// «Nueva operación»: se pide una sola vez al abrir el diálogo y se filtra en el
// cliente. Sale de los lotes FIFO abiertos, igual que Portfolio.
const router = Router();

router.get('/', async (_req: Request, res: Response) => {
  const { rows } = await db.query(
    `SELECT asset, wallet_id, SUM(quantity_remaining) AS saldo
     FROM fifo_lots
     WHERE NOT is_closed AND quantity_remaining > 0
     GROUP BY asset, wallet_id
     HAVING SUM(quantity_remaining) > 0.000000001
     ORDER BY asset`,
  );
  res.json(rows.map(r => ({ asset: r.asset as string, wallet_id: r.wallet_id as string, saldo: Number(r.saldo) })));
});

export default router;
