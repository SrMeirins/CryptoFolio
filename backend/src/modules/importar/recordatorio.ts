import { db } from '../../db/client';
import type { SystemNotification } from '../notifications/collect';
import { readAjustesImportacion } from './ajustesImportacion';

// Recordatorio de reimportar (#550), en la categoría «Importar» de la campana:
// pasados N días desde la última importación. Se silencia como cualquier aviso.

const MS_DIA = 86_400_000;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function fechaLegible(d: Date, timeZone: string): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d);
  const get = (t: string) => Number(p.find(x => x.type === t)?.value);
  return `${get('day')} ${MESES[get('month') - 1]} ${get('year')}`;
}

/** Aviso si han pasado `dias` o más desde la última importación; sin importaciones o con 0 días, ninguno. */
export function avisoRecordatorio(ultima: Date | null, dias: number, now: Date, timeZone: string): SystemNotification[] {
  if (!ultima || dias <= 0 || now.getTime() - ultima.getTime() < dias * MS_DIA) return [];
  // El texto no cuenta los días transcurridos: así un aviso descartado no vuelve cada día,
  // solo tras una nueva importación seguida de otro plazo sin importar.
  return [{
    id: 'import-recordatorio', type: 'info', category: 'Importar',
    message: `Tu última importación fue el ${fechaLegible(ultima, timeZone)}: han pasado más de ${dias} días. Exporta lo nuevo de tus exchanges para tener la cartera y la fiscalidad al día.`,
  }];
}

export async function avisosRecordatorio(timeZone: string, now = new Date()): Promise<SystemNotification[]> {
  const { reminderDays } = await readAjustesImportacion(db);
  if (reminderDays <= 0) return [];
  const { rows } = await db.query<{ ultima: Date | null }>(
    `SELECT MAX(imported_at) AS ultima FROM csv_imports WHERE tipo = 'transacciones'`,
  );
  return avisoRecordatorio(rows[0]?.ultima ?? null, reminderDays, now, timeZone);
}
