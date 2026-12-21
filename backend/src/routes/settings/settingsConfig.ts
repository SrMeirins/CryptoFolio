import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../db/client';
import { MAX_LENGTH_SHORT } from '../../modules/validation/textLength';
import { DISPLAY_CURRENCIES } from '../../modules/fiat/displayCurrency';
import { sendZodError } from './settingsShared';
import { VIEWS_KEY } from '../../modules/history/savedViews';
import { preferenceSchemas } from '../../modules/settings/preferences';
import { autoBackupAvailability } from '../../modules/backup/autoBackup';
import { listAutoBackups } from '../../modules/backup/autoBackupStore';
import { DISMISSED_KEY } from '../../modules/notifications/preferences';
import { DEFAULT_TIMEZONE, TIMEZONE_CONFIG_KEY, getTimezoneInfo, invalidateTimezoneCache, isValidTimeZone } from '../../modules/time/appTimezone';
import { COMISION_RED_CRITERIOS, COMISION_RED_KEY, DEFICIT_COSTE_CERO_KEY } from '../../modules/fifo/constants';
import { COMISION_PLAN_KEY } from '../../modules/fiscal/planRepo';
import { marcarRecalculoPendiente, RECALCULO_PENDIENTE_KEY } from '../../modules/fifo/recalculoPendiente';
import { EXPORT_PREFS_KEY, FORMATOS_EXPORT, SECCIONES } from '../../modules/fiscal/export/datosExport';

const router = Router();

// Tamaño máximo de un valor de configuración (#369): las claves actuales usan
// valores cortos; un límite evita cargas enormes en app_config.
export const MAX_CONFIG_VALUE = 2000;
// Claves con API propia: no se escriben con el PUT genérico.
// irpf_tramos_tipos (#452): los tipos IRPF van por ejercicio en /fiscal/escalas.
const PROTECTED_KEYS = new Set([VIEWS_KEY, DISMISSED_KEY, 'irpf_tramos_tipos', RECALCULO_PENDIENTE_KEY]);

const configSchema = z.object({
  key:   z.string().min(1, 'key es requerido').max(MAX_LENGTH_SHORT, `key no puede superar ${MAX_LENGTH_SHORT} caracteres`)
    .refine(k => !PROTECTED_KEYS.has(k), 'esta clave se gestiona con su propia API'),
  value: z.union([z.string().max(MAX_CONFIG_VALUE, `value no puede superar ${MAX_CONFIG_VALUE} caracteres`), z.number(), z.boolean()], { error: 'value es requerido' }),
});

// Claves con un conjunto cerrado de valores: se valida el valor antes de
// guardarlo para que un cliente no deje la app en un estado inválido.
const restrictedValues: Record<string, z.ZodType<string>> = {
  display_currency: z.enum(DISPLAY_CURRENCIES, { error: 'display_currency debe ser EUR o USD' }),
  theme: z.enum(['dark', 'light', 'system'], { error: 'theme debe ser dark, light o system' }),
  // Zona horaria (#388): una zona IANA conocida (lista blanca) o «» para volver
  // a la de la variable APP_TIMEZONE o la de por defecto.
  [TIMEZONE_CONFIG_KEY]: z.string().refine(v => v === '' || isValidTimeZone(v), 'timezone debe ser una zona horaria IANA válida (p. ej. Europe/Madrid)'),
  // Preferencias de General (#446): umbral de polvo, privacidad al abrir y página de inicio.
  ...preferenceSchemas,
  // Comisión de red en traspasos a wallets propias (#532).
  [COMISION_RED_KEY]: z.enum(COMISION_RED_CRITERIOS, { error: `${COMISION_RED_KEY} debe ser transmision o coste` }),
  // Opción prudente (#709): la parte sin lote computa con coste 0.
  [DEFICIT_COSTE_CERO_KEY]: z.enum(['true', 'false'], { error: `${DEFICIT_COSTE_CERO_KEY} debe ser true o false` }),
  // Comisión estimada del plan de ventas (#546): porcentaje de 0 a 10 con hasta 3 decimales.
  // Preferencias de exportación (#547): JSON con el formato y las secciones.
  [EXPORT_PREFS_KEY]: z.string().refine(v => {
    try {
      return z.object({ formato: z.enum(FORMATOS_EXPORT), secciones: z.array(z.enum(SECCIONES)).min(1).max(SECCIONES.length) }).strict().safeParse(JSON.parse(v)).success;
    } catch { return false; }
  }, `${EXPORT_PREFS_KEY}: JSON con formato y secciones válidos`),
  [COMISION_PLAN_KEY]: z.string().regex(/^\d{1,2}(\.\d{1,3})?$/, `${COMISION_PLAN_KEY}: porcentaje con punto decimal`)
    .refine(v => Number(v) <= 10, `${COMISION_PLAN_KEY} va de 0 a 10`),
};

// Opciones que cambian las cifras del FIFO (#709), con su valor por defecto:
// cambiarlas deja el recálculo pendiente hasta que el motor termine.
const OPCIONES_FIFO: Record<string, string> = { [COMISION_RED_KEY]: 'transmision', [DEFICIT_COSTE_CERO_KEY]: 'false' };

const GUARDAR = `INSERT INTO app_config (key, value) VALUES ($1, $2)
                 ON CONFLICT (key) DO UPDATE SET value = $2, updated_at = NOW()`;

/** Guarda una opción del FIFO y, si cambia, marca el recálculo como pendiente en la misma transacción. */
async function guardarOpcionFifo(key: string, value: string): Promise<void> {
  await db.transaction(async client => {
    const previa = await client.query('SELECT value FROM app_config WHERE key = $1 FOR UPDATE', [key]);
    await client.query(GUARDAR, [key, value]);
    if ((previa.rows[0]?.value ?? OPCIONES_FIFO[key]) !== value) await marcarRecalculoPendiente(client);
  });
}

// ── GET /api/settings/config ───────────────────────────────────────────────
router.get('/config', async (_req: Request, res: Response) => {
  const result = await db.query('SELECT key, value FROM app_config');
  const config: Record<string, string> = {};
  for (const row of result.rows) config[row.key] = row.value;
  res.json(config);
});

// ── PUT /api/settings/config ───────────────────────────────────────────────
router.put('/config', async (req: Request, res: Response) => {
  const validation = configSchema.safeParse(req.body);
  if (!validation.success) {
    sendZodError(res, validation.error);
    return;
  }
  const { key, value } = validation.data;
  const restricted = restrictedValues[key]?.safeParse(value);
  if (restricted && !restricted.success) {
    sendZodError(res, restricted.error);
    return;
  }
  if (key === TIMEZONE_CONFIG_KEY && value === '') {
    await db.query('DELETE FROM app_config WHERE key = $1', [key]);
  } else if (Object.hasOwn(OPCIONES_FIFO, key)) {
    await guardarOpcionFifo(key, String(value));
  } else {
    await db.query(GUARDAR, [key, String(value)]);
  }
  if (key === TIMEZONE_CONFIG_KEY) invalidateTimezoneCache();
  res.json({ success: true });
});

// ── GET /api/settings/timezone ─────────────────────────────────────────────
// Zona efectiva (#388), de dónde sale (ajuste, variable o por defecto) y el
// ajuste guardado si no es válido y se ha ignorado.
router.get('/timezone', async (_req: Request, res: Response) => {
  const info = await getTimezoneInfo(db);
  res.json({ ...info, default: DEFAULT_TIMEZONE });
});

// ── GET /api/settings/stats ────────────────────────────────────────────────
router.get('/stats', async (_req: Request, res: Response) => {
  const [txs, lots, imports, cache, wallets, assets, health] = await Promise.all([
    db.query('SELECT COUNT(*) FROM transactions'),
    db.query('SELECT COUNT(*) FROM fifo_lots'),
    db.query('SELECT COUNT(*) FROM csv_imports'),
    db.query('SELECT COUNT(*) FROM price_cache'),
    db.query('SELECT COUNT(*) FROM wallets'),
    db.query('SELECT COUNT(*) FROM asset_metadata'),
    // Salud (#454): tamaño en disco, última importación y último FIFO (los
    // lotes se recrean en cada ejecución, así que su fecha es la del FIFO).
    db.query(`SELECT pg_database_size(current_database()) AS size,
                     (SELECT MAX(imported_at) FROM csv_imports) AS last_import,
                     (SELECT MAX(created_at) FROM fifo_lots) AS last_fifo`),
  ]);
  const av = autoBackupAvailability();
  const [lastBackup] = av.available ? await listAutoBackups(av.dir).catch(() => []) : [];
  const h = health.rows[0];
  res.json({
    transactions: parseInt(txs.rows[0].count),
    fifoLots:     parseInt(lots.rows[0].count),
    imports:      parseInt(imports.rows[0].count),
    priceCache:   parseInt(cache.rows[0].count),
    wallets:      parseInt(wallets.rows[0].count),
    assets:       parseInt(assets.rows[0].count),
    dbSizeBytes:  Number(h.size),
    lastImportAt: h.last_import ? new Date(h.last_import).toISOString() : null,
    lastFifoAt:   h.last_fifo ? new Date(h.last_fifo).toISOString() : null,
    lastBackupAt: lastBackup?.created_at ?? null,
  });
});

export default router;
