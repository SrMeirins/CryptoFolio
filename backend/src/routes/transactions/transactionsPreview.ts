import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../db/client';
import { lookupHistoricalPriceEur } from '../../modules/prices/binance';
import { ZERO_COST_OPS, transactionFieldsSchema, transactionIdSchema, resolveFinalAssetAmount, sendZodError } from './transactionsShared';
import { prepararOperacion, escribirOperacion, simbolosDesconocidos, validarAltaManual, ajustePrecargaDeFila } from './transactionsInsert';
import { simularEfecto, SimulacionSustituida, type EfectoSimulado } from '../../modules/fifo/simulacion';
import { ActivoEnConflicto } from '../../modules/prices/catalogoCoinGecko';
import { textoComisionMayor } from '../../modules/fifo/comisionMayor';
import { textoSinPrecio } from '../../modules/fifo/sinPrecio';

const router = Router();

/** Cuerpo de la vista previa: los campos de la operación y, al editar, su id. */
const vistaPreviaSchema = transactionFieldsSchema.extend({ editId: transactionIdSchema.nullish() });
type VistaPrevia = z.infer<typeof vistaPreviaSchema>;

/**
 * Efecto real de la operación (#551): el motor FIFO ejecutado sobre el historial
 * con la operación escrita como al guardar (misma validación, misma fila, mismo
 * INSERT o UPDATE) y deshecho después. Sin efecto, el motivo.
 */
async function simularOperacion(datos: VistaPrevia): Promise<{ efecto: EfectoSimulado } | { motivo: string }> {
  // El motor pide los precios antes de la transacción que se deshace (#737): con un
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
      }, ajustePrecargaDeFila(op.fila, editId)),
    };
  } catch (err) {
    if (err instanceof ActivoEnConflicto) return { motivo: err.message };
    if (err instanceof SimulacionSustituida) return { motivo: 'sustituida' };
    console.error('[WARN] POST /api/transactions/manual/preview: simulación no disponible:', err instanceof Error ? err.message : err);
    return { motivo: 'No se pudo calcular ahora. Se calculará al guardar.' };
  }
}

/**
 * Tiempo máximo que la vista previa espera al precio informativo del día (#866). El precio solo se
 * muestra: no entra en la simulación. Si el proveedor (Binance, CoinGecko) tarda por sus reintentos o
 * su cola, la vista previa sigue sin él en lugar de quedarse esperando antes de simular.
 */
export const LIMITE_PRECIO_VISTA_PREVIA_MS = 5_000;

/**
 * Precio del día acotado en el tiempo: null si no hay, si falla o si no llega a tiempo. La consulta
 * que vence sigue en segundo plano (lookupHistoricalPriceEur no admite cancelación) y, al terminar,
 * deja el precio en la caché; su resultado ya no se usa.
 */
export async function precioInformativo(asset: string, date: Date, limiteMs = LIMITE_PRECIO_VISTA_PREVIA_MS): Promise<number | null> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  // `Promise.resolve().then` también recoge un fallo síncrono de la consulta.
  const consulta = Promise.resolve().then(() => lookupHistoricalPriceEur(asset, date)).then(p => (p !== null && p > 0 ? p : null), () => null);
  const limite = new Promise<null>(resolve => { temporizador = setTimeout(() => resolve(null), limiteMs); });
  try {
    return await Promise.race([consulta, limite]);
  } finally {
    clearTimeout(temporizador);
  }
}

// ── POST /api/transactions/manual/preview ──────────────────────────────────
router.post('/manual/preview', async (req: Request, res: Response) => {
  const validation = vistaPreviaSchema.safeParse(req.body);
  if (!validation.success) { sendZodError(res, validation.error); return; }
  const datos = validation.data;
  const date = new Date(datos.timestamp);
  const warnings: string[] = [];

  // Lo que el guardado rechazaría (fecha imposible, activo fuera del catálogo) se dice ya aquí (#720).
  const invalida = await validarAltaManual(datos);
  if (invalida) warnings.push(invalida);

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
  // Es informativo y va acotado (#866); la simulación de abajo no se acota aquí: su resultado
  // depende de los precios que usa el motor y el cliente ya corta a los 25 s.
  const { finalAsset } = resolveFinalAssetAmount(datos.operationType, datos.asset, datos.amount, datos.feeAsset, datos.feeAmount);
  let priceEur: number | null = null;
  // Con la fecha o el activo ya inválidos no se consulta la red (#720).
  if (!invalida && finalAsset && !ZERO_COST_OPS.has(datos.operationType)) {
    priceEur = await precioInformativo(finalAsset, date);
  }

  // La ganancia o pérdida y el déficit de lotes son los del motor en la fecha de la
  // operación, no una aproximación con los lotes de hoy (#551).
  const simulada = invalida ? { motivo: invalida } : await simularOperacion(datos);
  const efecto = 'efecto' in simulada ? simulada.efecto : null;
  // Un aviso por activo, ya sumado (#847); si parte no tiene efecto fiscal, se dice cuánta.
  const cantidad = (n: number) => n.toLocaleString('es-ES', { maximumFractionDigits: 8 });
  for (const f of efecto?.faltantes ?? []) {
    const desglose = f.sinEfecto > 0 && f.efecto !== 'ninguno' ? ` (${cantidad(f.sinEfecto)} sin efecto en Fiscal)` : '';
    warnings.push(`Lotes insuficientes en esa fecha: faltan ${cantidad(f.cantidad)} ${f.asset} en esta wallet${desglose}.`);
  }
  for (const c of efecto?.comisionesMayores ?? []) warnings.push(textoComisionMayor(c));
  for (const o of efecto?.sinPrecio ?? []) warnings.push(textoSinPrecio(o));

  res.json({
    warnings, priceEur,
    estimatedGainLoss: efecto?.gananciaPerdidaEur ?? null,
    efecto,
    motivoSinEfecto: 'motivo' in simulada ? simulada.motivo : null,
  });
});

export default router;
