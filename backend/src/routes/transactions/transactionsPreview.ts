import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../db/client';
import { lookupHistoricalPriceEur } from '../../modules/prices/binance';
import { ZERO_COST_OPS, transactionFieldsSchema, transactionIdSchema, resolveFinalAssetAmount, sendZodError } from './transactionsShared';
import { prepararOperacion, escribirOperacion } from './transactionsInsert';
import { simularEfecto, SimulacionSustituida, type EfectoSimulado } from '../../modules/fifo/simulacion';
import { ActivoEnConflicto } from '../../modules/prices/catalogoCoinGecko';

const router = Router();

/** Cuerpo de la vista previa: los campos de la operación y, al editar, su id. */
const vistaPreviaSchema = transactionFieldsSchema.extend({ editId: transactionIdSchema.nullish() });
type VistaPrevia = z.infer<typeof vistaPreviaSchema>;

/** Símbolos (en mayúsculas) que la app no conoce: ni en asset_metadata ni en ninguna transacción. */
async function simbolosDesconocidos(simbolos: string[]): Promise<string[]> {
  const lista = [...new Set(simbolos.map(x => x.toUpperCase()))].filter(s => s !== 'EUR');
  if (lista.length === 0) return [];
  // Una consulta por símbolo y un EXISTS por columna (#684): así el planificador
  // estima con el valor concreto y usa los índices de expresión sobre UPPER().
  const conocidos = await Promise.all(lista.map(async s => (await db.query(
    `SELECT EXISTS (SELECT 1 FROM asset_metadata m WHERE m.symbol = $1)
         OR EXISTS (SELECT 1 FROM transactions t WHERE UPPER(t.asset) = $1)
         OR EXISTS (SELECT 1 FROM transactions t WHERE UPPER(t.cost_asset) = $1)
         OR EXISTS (SELECT 1 FROM transactions t WHERE UPPER(t.fee_asset) = $1) AS conocido`,
    [s],
  )).rows[0].conocido as boolean));
  return lista.filter((_, i) => !conocidos[i]);
}

/**
 * Efecto real de la operación (#551): el motor FIFO ejecutado sobre el historial
 * con la operación escrita como al guardar (misma validación, misma fila, mismo
 * INSERT o UPDATE) y deshecho después. Sin efecto, el motivo.
 */
async function simularOperacion(datos: VistaPrevia): Promise<{ efecto: EfectoSimulado } | { motivo: string }> {
  // El motor consulta precios por su cuenta (fuera de la transacción que se deshace): con un
  // símbolo que la app no conoce los guardaría. Sin simular, se calcula al guardar.
  const simbolos = [datos.asset, datos.costAsset, datos.feeAsset].filter((a): a is string => !!a);
  if ((await simbolosDesconocidos(simbolos)).length > 0) {
    return { motivo: 'Activo nuevo: el efecto se calcula al guardar' };
  }
  const editId = datos.editId ?? null;
  const op = await prepararOperacion(datos, editId);
  if ('error' in op) return { motivo: op.error };
  try {
    return {
      efecto: await simularEfecto(async client => {
        const { id } = await escribirOperacion(client, op, editId);
        if (id === null) throw new Error('La operación que se edita no existe');
        return id;
      }),
    };
  } catch (err) {
    if (err instanceof ActivoEnConflicto) return { motivo: err.message };
    if (err instanceof SimulacionSustituida) return { motivo: 'sustituida' };
    console.error('[WARN] POST /api/transactions/manual/preview: simulación no disponible:', err instanceof Error ? err.message : err);
    return { motivo: 'No se pudo calcular ahora. Se calculará al guardar.' };
  }
}

// ── POST /api/transactions/manual/preview ──────────────────────────────────
router.post('/manual/preview', async (req: Request, res: Response) => {
  const validation = vistaPreviaSchema.safeParse(req.body);
  if (!validation.success) { sendZodError(res, validation.error); return; }
  const datos = validation.data;
  const date = new Date(datos.timestamp);
  const warnings: string[] = [];

  if (date > new Date()) {
    warnings.push('La fecha introducida es futura. Verifica que sea correcta.');
  }

  // Solapamiento con imports. Al editar no se avisa de duplicar: la operación ya es una del rango (#551).
  if (!datos.editId) {
    const importRanges = await db.query(
      `SELECT ci.filename, MIN(t.timestamp) as date_from, MAX(t.timestamp) as date_to
       FROM csv_imports ci JOIN transactions t ON t.import_id = ci.id
       GROUP BY ci.id, ci.filename
       HAVING MIN(t.timestamp) <= $1 AND MAX(t.timestamp) >= $1`,
      [date],
    );
    for (const range of importRanges.rows) {
      const from = new Date(range.date_from);
      const to   = new Date(range.date_to);
      warnings.push(
        `La fecha está dentro del rango importado de "${range.filename}" ` +
        `(${from.toISOString().slice(0, 10)} – ${to.toISOString().slice(0, 10)}). ` +
        `Asegúrate de no duplicar la operación.`
      );
    }
  }

  // Fecha anterior al último registro: recálculo FIFO completo
  const lastTx = await db.query('SELECT MAX(timestamp) as last_ts FROM transactions');
  if (lastTx.rows[0].last_ts && date < new Date(lastTx.rows[0].last_ts)) {
    warnings.push(
      'Esta fecha es anterior a la última transacción registrada. ' +
      'Se recalcularán los lotes de las operaciones posteriores.'
    );
  }

  // Precio histórico (FORK siempre 0). La vista previa no escribe nada: usa la consulta
  // que no registra símbolos desconocidos ni guarda el centinela de «sin precio» (#551).
  const { finalAsset } = resolveFinalAssetAmount(datos.operationType, datos.asset, datos.amount, datos.feeAsset, datos.feeAmount);
  let priceEur: number | null = null;
  if (finalAsset && !ZERO_COST_OPS.has(datos.operationType)) {
    try { const p = await lookupHistoricalPriceEur(finalAsset, date); priceEur = p > 0 ? p : null; } catch { /* ignorar */ }
  }

  // La ganancia o pérdida y el déficit de lotes son los del motor en la fecha de la
  // operación, no una aproximación con los lotes de hoy (#551).
  const simulada = await simularOperacion(datos);
  const efecto = 'efecto' in simulada ? simulada.efecto : null;
  for (const f of efecto?.faltantes ?? []) {
    const cantidad = f.cantidad.toLocaleString('es-ES', { maximumFractionDigits: 8 });
    warnings.push(`Lotes insuficientes en esa fecha: faltan ${cantidad} ${f.asset} en esta wallet.`);
  }

  res.json({
    warnings, priceEur,
    estimatedGainLoss: efecto?.gananciaPerdidaEur ?? null,
    efecto,
    motivoSinEfecto: 'motivo' in simulada ? simulada.motivo : null,
  });
});

export default router;
