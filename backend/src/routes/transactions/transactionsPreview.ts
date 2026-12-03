import { Router, Request, Response } from 'express';
import { db } from '../../db/client';
import { lookupHistoricalPriceEur } from '../../modules/prices/binance';
import { CONSUME_OPS, OPEN_LOT_OPS, ZERO_COST_OPS, isFeeOperation, transactionFieldsSchema, transactionIdSchema, assetExistsInPortfolio, requiresExistingAsset, resolverDestino } from './transactionsShared';
import { resolverFilaManual, insertarFilaManual, actualizarFilaManual } from './transactionsInsert';
import { simularEfecto, type EfectoSimulado } from '../../modules/fifo/simulacion';
import { comprobarActivoDelCatalogo } from '../../modules/prices/catalogoCoinGecko';

const router = Router();

/** Todos los símbolos existen ya en `asset_metadata` o en alguna transacción (o son EUR). */
async function simbolosConocidos(simbolos: string[]): Promise<boolean> {
  for (const s of new Set(simbolos.map(x => x.toUpperCase()))) {
    if (s === 'EUR') continue;
    const { rows } = await db.query(
      `SELECT 1 FROM asset_metadata WHERE symbol = $1
       UNION ALL SELECT 1 FROM transactions WHERE UPPER(asset) = $1 OR UPPER(cost_asset) = $1 OR UPPER(fee_asset) = $1 LIMIT 1`,
      [s],
    );
    if (rows.length === 0) return false;
  }
  return true;
}

/**
 * Efecto real de la operación (#551): el motor FIFO ejecutado sobre el historial
 * con la operación dentro y deshecho después. Null si los datos aún no bastan
 * para insertarla (formulario a medias) o la wallet no existe.
 * `editId`: al editar, la operación original se retira antes de insertar la nueva.
 */
async function simularOperacion(body: unknown, editId: string | null): Promise<EfectoSimulado | null> {
  const datos = transactionFieldsSchema.safeParse(body);
  if (!datos.success || !datos.data.wallet_id) return null;
  // El motor consulta precios por su cuenta (fuera de la transacción que se deshace): con un
  // símbolo que la app no conoce los guardaría. Sin simular, se calcula al guardar.
  const simbolos = [datos.data.asset, datos.data.costAsset, datos.data.feeAsset].filter((a): a is string => !!a);
  if (!(await simbolosConocidos(simbolos))) return null;
  // Un activo del catálogo cuyo símbolo la app ya conoce con otro id: el motor valoraría otra moneda (#677).
  if (datos.data.activoCatalogo && datos.data.asset) {
    try { await comprobarActivoDelCatalogo(datos.data.asset, datos.data.activoCatalogo); } catch { return null; }
  }
  if (datos.data.asset && requiresExistingAsset(datos.data.operationType) && !(await assetExistsInPortfolio(db, datos.data.asset))) return null;
  const wallet = await db.query('SELECT 1 FROM wallets WHERE id = $1', [datos.data.wallet_id]);
  if (wallet.rows.length === 0) return null;
  // Destino (#676): con uno no válido (el mismo que el origen, inexistente) no se simula.
  const destino = await resolverDestino(db, datos.data, datos.data.wallet_id, false);
  if ('error' in destino) return null;
  try {
    const fila = await resolverFilaManual(datos.data, datos.data.wallet_id, destino.id);
    return await simularEfecto(async client => {
      // Al editar se actualiza la fila (como hace el PUT) y no se borra y reinserta:
      // conserva su id, sus comisiones enlazadas y el resto de columnas importadas.
      if (editId) return actualizarFilaManual(client, editId, fila);
      return insertarFilaManual(client, fila);
    });
  } catch (err) {
    console.error('[WARN] POST /api/transactions/manual/preview: simulación no disponible:', err instanceof Error ? err.message : err);
    return null;
  }
}

// ── POST /api/transactions/manual/preview ──────────────────────────────────
router.post('/manual/preview', async (req: Request, res: Response) => {
  const {
    operationType, asset, amount, costAsset, costAmount,
    timestamp, wallet_id, destinationWalletId, feeAsset, feeAmount,
  } = req.body;

  const isFeeOp = isFeeOperation(operationType);
  const resolvedAsset  = isFeeOp ? (feeAsset  ?? asset)  : asset;
  const resolvedAmount = isFeeOp ? (feeAmount ?? amount) : amount;

  if (!operationType || !timestamp) {
    res.status(400).json({ error: 'operationType y timestamp son requeridos' });
    return;
  }

  const date = new Date(timestamp);
  const warnings: string[] = [];

  // Advertencia: fecha en el futuro
  if (date > new Date()) {
    warnings.push('La fecha introducida es futura. Verifica que sea correcta.');
  }

  // Advertencia: solapamiento con imports
  const importRanges = await db.query(
    `SELECT ci.filename, MIN(t.timestamp) as date_from, MAX(t.timestamp) as date_to
     FROM csv_imports ci JOIN transactions t ON t.import_id = ci.id
     GROUP BY ci.id, ci.filename`
  );
  // Al editar no se avisa de duplicar: la operación ya es una del rango (#551).
  const editando = transactionIdSchema.safeParse(req.body.editId).success;
  for (const range of editando ? [] : importRanges.rows) {
    const from = new Date(range.date_from);
    const to   = new Date(range.date_to);
    if (date >= from && date <= to) {
      warnings.push(
        `La fecha está dentro del rango importado de "${range.filename}" ` +
        `(${from.toISOString().slice(0, 10)} – ${to.toISOString().slice(0, 10)}). ` +
        `Asegúrate de no duplicar la operación.`
      );
    }
  }

  // Advertencia: fecha anterior al último registro → recálculo FIFO completo
  const lastTx = await db.query('SELECT MAX(timestamp) as last_ts FROM transactions');
  if (lastTx.rows[0].last_ts && date < new Date(lastTx.rows[0].last_ts)) {
    warnings.push(
      'Esta fecha es anterior a la última transacción registrada. ' +
      'Se recalcularán todos los lotes FIFO posteriores.'
    );
  }

  // Precio histórico (FORK siempre 0). La vista previa no escribe nada: usa la consulta
  // que no registra símbolos desconocidos ni guarda el centinela de «sin precio» (#551).
  let priceEur: number | null = null;
  if (resolvedAsset && !ZERO_COST_OPS.has(operationType)) {
    try { const p = await lookupHistoricalPriceEur(resolvedAsset, date); priceEur = p > 0 ? p : null; } catch { /* ignorar */ }
  }

  let estimatedGainLoss: number | null = null;
  const affectedLots: unknown[] = [];
  let newLot: unknown = null;
  const transferLots: unknown[] = [];

  // Preview de venta / consumo de lotes
  if (CONSUME_OPS.has(operationType) && resolvedAmount && wallet_id) {
    const lots = await db.query(
      `SELECT id, quantity_remaining, cost_basis_eur, price_per_unit_eur, opened_at
       FROM fifo_lots
       WHERE asset = $1 AND wallet_id = $2 AND is_closed = FALSE AND quantity_remaining > 0
       ORDER BY opened_at ASC`,
      [resolvedAsset, wallet_id]
    );

    let proceedsEur = 0;
    if (costAsset === 'EUR' && costAmount) {
      proceedsEur = parseFloat(costAmount);
    } else if (priceEur) {
      proceedsEur = parseFloat(resolvedAmount) * priceEur;
    }

    let remaining = parseFloat(resolvedAmount);
    let totalCost = 0;
    const proceedsPerUnit = remaining > 0 ? proceedsEur / remaining : 0;

    for (const lot of lots.rows) {
      if (remaining <= 0) break;
      const consumed     = Math.min(parseFloat(lot.quantity_remaining), remaining);
      const proportion   = consumed / parseFloat(lot.quantity_remaining);
      const costConsumed = parseFloat(lot.cost_basis_eur) * proportion;
      totalCost += costConsumed;
      remaining -= consumed;
      affectedLots.push({
        lotId: lot.id,
        openedAt: lot.opened_at,
        consumed,
        costConsumed,
        proceedsEur: consumed * proceedsPerUnit,
        pricePerUnit: lot.price_per_unit_eur,
      });
    }

    if (remaining > 0.0001) {
      warnings.push(`Lotes insuficientes: faltan ${remaining.toFixed(6)} ${resolvedAsset ?? ''} en esta wallet.`);
    }

    estimatedGainLoss = proceedsEur - totalCost;
  }

  // Preview de apertura de lote (BUY / income)
  if (OPEN_LOT_OPS.has(operationType) && resolvedAmount) {
    const qty    = parseFloat(resolvedAmount);
    const price  = ZERO_COST_OPS.has(operationType) ? 0 : (priceEur ?? 0);
    const cost   = costAsset === 'EUR' && costAmount ? parseFloat(costAmount) : qty * price;
    newLot = { asset: resolvedAsset, quantity: qty, costBasisEur: cost, pricePerUnit: price };
  }

  // Preview de transferencia: lotes que se moverán
  if (operationType === 'TRANSFER_INTERNAL' && resolvedAmount && wallet_id && destinationWalletId) {
    if (wallet_id === destinationWalletId) {
      warnings.push('El wallet origen y destino son el mismo.');
    } else {
      const lots = await db.query(
        `SELECT quantity_remaining, cost_basis_eur, price_per_unit_eur, opened_at
         FROM fifo_lots
         WHERE asset = $1 AND wallet_id = $2 AND is_closed = FALSE AND quantity_remaining > 0
         ORDER BY opened_at ASC`,
        [resolvedAsset, wallet_id]
      );
      let remaining = parseFloat(resolvedAmount);
      for (const lot of lots.rows) {
        if (remaining <= 0) break;
        const moved = Math.min(parseFloat(lot.quantity_remaining), remaining);
        transferLots.push({ openedAt: lot.opened_at, moved, pricePerUnit: lot.price_per_unit_eur });
        remaining -= moved;
      }
      if (remaining > 0.0001) {
        warnings.push(`Lotes insuficientes para transferir: faltan ${remaining.toFixed(6)} ${resolvedAsset ?? ''}.`);
      }
    }
  }

  // Con la simulación, la ganancia o pérdida es la del motor y no la aproximación
  // de arriba: coincide con la que dará tras guardar (#551).
  const editIdCheck = transactionIdSchema.safeParse(req.body.editId);
  const efecto = await simularOperacion(req.body, editIdCheck.success ? editIdCheck.data : null);
  if (efecto) {
    estimatedGainLoss = efecto.gananciaPerdidaEur;
    for (const f of efecto.faltantes) {
      const aviso = `Lotes insuficientes: faltan ${f.cantidad.toFixed(6)} ${f.asset} en esta wallet.`;
      if (!warnings.some(w => w.startsWith('Lotes insuficientes'))) warnings.push(aviso);
    }
  }

  res.json({ warnings, priceEur, estimatedGainLoss, affectedLots, newLot, transferLots, efecto });
});

export default router;
