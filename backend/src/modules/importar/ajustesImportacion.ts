import { z } from 'zod';
import type { Queryable } from '../backup/backupTables';

// Ajustes de Importar (#550), en app_config con valores cerrados. Sin guardar:
// copia previa activada y recordatorio cada 30 días.

export const IMPORT_BACKUP_KEY = 'import_backup_before';
export const IMPORT_REMINDER_KEY = 'import_reminder_days';

/** Días entre recordatorios permitidos; 0 los desactiva. */
export const REMINDER_DAYS = ['0', '7', '14', '30', '60', '90'] as const;

export const importacionSchemas: Record<string, z.ZodType<string>> = {
  [IMPORT_BACKUP_KEY]: z.enum(['true', 'false'], { error: `${IMPORT_BACKUP_KEY} debe ser true o false` }),
  [IMPORT_REMINDER_KEY]: z.enum(REMINDER_DAYS, { error: `${IMPORT_REMINDER_KEY} debe ser 0, 7, 14, 30, 60 o 90 (días)` }),
};

export interface AjustesImportacion { backupBefore: boolean; reminderDays: number }
export const AJUSTES_IMPORTACION_DEFECTO: AjustesImportacion = { backupBefore: true, reminderDays: 30 };

/** Lee los ajustes; un valor que no pase su validación cuenta como el de por defecto. */
export function parseAjustesImportacion(config: Record<string, string | undefined>): AjustesImportacion {
  const valid = (key: string) => {
    const v = config[key];
    return v !== undefined && importacionSchemas[key].safeParse(v).success ? v : undefined;
  };
  const backup = valid(IMPORT_BACKUP_KEY);
  const reminder = valid(IMPORT_REMINDER_KEY);
  return {
    backupBefore: backup === undefined ? AJUSTES_IMPORTACION_DEFECTO.backupBefore : backup === 'true',
    reminderDays: reminder === undefined ? AJUSTES_IMPORTACION_DEFECTO.reminderDays : Number(reminder),
  };
}

export async function readAjustesImportacion(client: Queryable): Promise<AjustesImportacion> {
  const { rows } = await client.query<{ key: string; value: string }>(
    'SELECT key, value FROM app_config WHERE key = ANY($1)',
    [[IMPORT_BACKUP_KEY, IMPORT_REMINDER_KEY]],
  );
  return parseAjustesImportacion(Object.fromEntries(rows.map(r => [r.key, r.value])));
}
