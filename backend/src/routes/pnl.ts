import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { estadoPreparacion, getDailyPnl } from '../modules/pnl/pnlService';
import { getIntradayPnl } from '../modules/pnl/intraday';
import { MIN_BASE_ABS, MIN_BASE_SHARE } from '../modules/pnl/dailyPnl';
import { versionDatosPnl } from '../modules/pnl/positions';
import { getDayDetail, getDaysDetail } from '../modules/pnl/dayDetail';
import { localDateOf } from '../modules/prices/closePrices';
import { db } from '../db/client';
import { getAppTimezone } from '../modules/time/appTimezone';
import { currencySchema } from '../modules/fiat/displayCurrency';
import { sendInternalError } from '../middleware/errorHandler';

const router = Router();

// Rango máximo de la consulta (~10 años) para acotar el cálculo.
const MAX_RANGE_DAYS = 3700;

const isRealDay = (d: string) => {
  const parsed = new Date(`${d}T00:00:00.000Z`);
  return !isNaN(parsed.getTime()) && parsed.toISOString().startsWith(d);
};
// Primera fecha admitida: anterior a cualquier cartera posible; evita años absurdos que acababan en 500.
const MIN_DAY = '2009-01-01';
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isRealDay).refine(d => d >= MIN_DAY);

const querySchema = z.strictObject({
  from: daySchema.optional(),
  to: daySchema.optional(),
  currency: currencySchema,
  // Refresco incremental (#739): solo los días desde `since`, siempre que `serie`
  // siga siendo la de los datos actuales (solo con la serie completa, sin from ni to).
  since: daySchema.optional(),
  serie: z.string().max(200).optional(),
});

/**
 * Reglas del rango que dependen de «hoy» en la zona de la aplicación (#389):
 * se comprueban tras validar el formato, con la zona ya resuelta. null si es válido.
 */
export function rangeError(q: { from?: string; to?: string }, today: string): string | null {
  if (q.to && q.to > today) return 'to no puede ser futura';
  if (q.from && q.to && q.from > q.to) return 'from debe ser anterior o igual a to';
  if (q.from) {
    const end = Date.parse(`${q.to ?? today}T00:00:00Z`);
    if ((end - Date.parse(`${q.from}T00:00:00Z`)) / 86_400_000 > MAX_RANGE_DAYS) return `rango máximo ${MAX_RANGE_DAYS} días`;
  }
  return null;
}

// GET /api/v1/pnl/daily?from=YYYY-MM-DD&to=YYYY-MM-DD&currency=EUR|USD
// P&L diario por día local (zona de la aplicación, #389) y rentabilidad acumulada (TWR).
// Sin `from`: desde la primera actividad; sin `to`: hasta hoy (en vivo).
router.get('/daily', async (req: Request, res: Response) => {
  try {
    const parsed = querySchema.safeParse(req.query);
    const today = localDateOf(await getAppTimezone(db), Date.now());
    if (!parsed.success || rangeError(parsed.data, today)) {
      res.status(400).json({ error: 'Parámetros inválidos: from/to en formato YYYY-MM-DD desde 2009, from ≤ to, sin fechas futuras y rango máximo de ~10 años' });
      return;
    }
    const { since, serie: serieCliente, ...consulta } = parsed.data;
    // Versión de los datos y zona: se leen antes de calcular, así que si algo
    // cambia durante el cálculo la siguiente petición verá otra y pedirá todo.
    const base = `${await versionDatosPnl()}#${await getAppTimezone(db)}`;
    const resultado = await getDailyPnl(consulta);
    // Umbral de capital ínfimo (#353): depende del pico de toda la serie y fija
    // qué días tienen %. Si cambia, los días anteriores a since pueden cambiar:
    // forma parte de la serie y entonces se devuelve entera.
    const pico = resultado.days.reduce((m, d) => Math.max(m, d.value ?? 0), 0);
    const serie = `${base}#${Math.max(MIN_BASE_ABS, pico * MIN_BASE_SHARE).toFixed(2)}`;
    const parcial = since !== undefined && !consulta.from && !consulta.to && serieCliente === serie && !serie.startsWith('#');
    res.json(parcial
      ? { ...resultado, serie, parcial: true, days: resultado.days.filter(d => d.date >= since) }
      : { ...resultado, serie });
  } catch (e) {
    sendInternalError(res, e, 'GET /api/v1/pnl/daily');
  }
});

// GET /api/v1/pnl/preparacion (#334): ¿están todos los cierres históricos?
// Progreso por activos; mientras no esté completo, el dashboard muestra carga.
router.get('/preparacion', async (_req: Request, res: Response) => {
  try {
    res.json(await estadoPreparacion());
  } catch (e) {
    sendInternalError(res, e, 'GET /api/v1/pnl/preparacion');
  }
});

const intradaySchema = z.strictObject({ currency: currencySchema });

// GET /api/v1/pnl/intraday?currency=EUR|USD
// Evolución de las últimas 24 h cada 15 min más el instante actual (#215).
router.get('/intraday', async (req: Request, res: Response) => {
  const parsed = intradaySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Parámetros inválidos: solo se admite currency=EUR|USD' });
    return;
  }
  try {
    res.json(await getIntradayPnl(parsed.data.currency));
  } catch (e) {
    sendInternalError(res, e, 'GET /api/v1/pnl/intraday');
  }
});

const dayQuerySchema = z.strictObject({ date: daySchema, currency: currencySchema });

// GET /api/v1/pnl/day?date=YYYY-MM-DD&currency=EUR|USD
// Detalle de un día del calendario: cifras y reparto del P&L por activo (#216).
router.get('/day', async (req: Request, res: Response) => {
  try {
    const parsed = dayQuerySchema.safeParse(req.query);
    // Sin fechas futuras en la zona de la aplicación (#389).
    if (!parsed.success || parsed.data.date > localDateOf(await getAppTimezone(db), Date.now())) {
      res.status(400).json({ error: 'Parámetros inválidos: date en formato YYYY-MM-DD desde 2009, no futura; currency=EUR|USD' });
      return;
    }
    const detail = await getDayDetail(parsed.data.date, parsed.data.currency);
    if (!detail) {
      res.status(404).json({ error: 'Sin actividad ese día' });
      return;
    }
    res.json(detail);
  } catch (e) {
    sendInternalError(res, e, 'GET /api/v1/pnl/day');
  }
});

// Máximo de días por consulta por lote y separación máxima entre el primero y el último.
const MAX_DIAS_LOTE = 31;
const MAX_RANGO_LOTE = 62;
const daysQuerySchema = z.strictObject({
  dates: z.string().transform(v => [...new Set(v.split(','))]).pipe(z.array(daySchema).min(1).max(MAX_DIAS_LOTE)),
  currency: currencySchema,
});

// GET /api/v1/pnl/days?dates=YYYY-MM-DD,YYYY-MM-DD&currency=EUR|USD (#739)
// Detalle de varios días en una sola consulta (el resumen de 7 días del Dashboard).
// Los días sin actividad no aparecen: sin operaciones responde 200 con lista vacía.
router.get('/days', async (req: Request, res: Response) => {
  try {
    const parsed = daysQuerySchema.safeParse(req.query);
    const today = localDateOf(await getAppTimezone(db), Date.now());
    const ordenadas = parsed.success ? [...parsed.data.dates].sort() : [];
    const rango = ordenadas.length ? (Date.parse(`${ordenadas[ordenadas.length - 1]}T00:00:00Z`) - Date.parse(`${ordenadas[0]}T00:00:00Z`)) / 86_400_000 : 0;
    if (!parsed.success || ordenadas[ordenadas.length - 1] > today || rango > MAX_RANGO_LOTE) {
      res.status(400).json({ error: `Parámetros inválidos: dates con hasta ${MAX_DIAS_LOTE} fechas distintas YYYY-MM-DD desde 2009 separadas por comas, no futuras y a menos de ${MAX_RANGO_LOTE} días entre la primera y la última; currency=EUR|USD` });
      return;
    }
    res.json({ currency: parsed.data.currency, days: await getDaysDetail(parsed.data.dates, parsed.data.currency) });
  } catch (e) {
    sendInternalError(res, e, 'GET /api/v1/pnl/days');
  }
});

export default router;
