import { describe, expect, it } from 'vitest';
import { avisoRecordatorio } from './recordatorio';
import { parseAjustesImportacion, importacionSchemas } from './ajustesImportacion';

const ahora = new Date('2026-12-04T10:00:00Z');
const hace = (dias: number) => new Date(ahora.getTime() - dias * 86_400_000);

describe('avisoRecordatorio', () => {
  it('avisa cuando pasa el plazo, con la fecha de la última importación', () => {
    const [a] = avisoRecordatorio(hace(31), 30, ahora, 'Europe/Madrid');
    expect(a).toMatchObject({ id: 'import-recordatorio', category: 'Importar', type: 'info' });
    expect(a.message).toContain('3 nov 2026');
    expect(a.message).toContain('30 días');
  });

  it('no avisa dentro del plazo, desactivado o sin importaciones', () => {
    expect(avisoRecordatorio(hace(10), 30, ahora, 'UTC')).toEqual([]);
    expect(avisoRecordatorio(hace(400), 0, ahora, 'UTC')).toEqual([]);
    expect(avisoRecordatorio(null, 30, ahora, 'UTC')).toEqual([]);
  });

  it('el texto no cambia con los días transcurridos (un descarte no vuelve cada día)', () => {
    const a = avisoRecordatorio(hace(40), 30, ahora, 'UTC')[0];
    const b = avisoRecordatorio(hace(40), 30, new Date(ahora.getTime() + 5 * 86_400_000), 'UTC')[0];
    expect(a.message.replace(/\d+ \w{3} \d{4}/, '')).toBe(b.message.replace(/\d+ \w{3} \d{4}/, ''));
  });
});

describe('ajustes de importación', () => {
  it('por defecto: copia previa activada y recordatorio a 30 días', () => {
    expect(parseAjustesImportacion({})).toEqual({ backupBefore: true, reminderDays: 30 });
  });

  it('un valor inválido cuenta como el de por defecto', () => {
    expect(parseAjustesImportacion({ import_backup_before: 'quizá', import_reminder_days: '5' })).toEqual({ backupBefore: true, reminderDays: 30 });
    expect(parseAjustesImportacion({ import_backup_before: 'false', import_reminder_days: '0' })).toEqual({ backupBefore: false, reminderDays: 0 });
  });

  it('el esquema solo admite valores cerrados', () => {
    expect(importacionSchemas.import_reminder_days.safeParse('45').success).toBe(false);
    expect(importacionSchemas.import_backup_before.safeParse('true').success).toBe(true);
  });
});
