// Ajustes de Importar (#550). Funciones puras: leen app_config con un valor por
// defecto seguro si falta o no es válido (el backend ya lo valida al guardar).

export const IMPORT_BACKUP_KEY = 'import_backup_before'
export const IMPORT_REMINDER_KEY = 'import_reminder_days'

export const RECORDATORIO_OPCIONES = [
  { value: 0, label: 'Nunca' },
  { value: 7, label: 'Cada 7 días' },
  { value: 14, label: 'Cada 14 días' },
  { value: 30, label: 'Cada 30 días' },
  { value: 60, label: 'Cada 60 días' },
  { value: 90, label: 'Cada 90 días' },
] as const

type Config = Readonly<Record<string, string>> | undefined

/** ¿Copia de seguridad antes de importar? Por defecto, sí. */
export function copiaPrevia(config: Config): boolean {
  return config?.[IMPORT_BACKUP_KEY] !== 'false'
}

/** Días entre recordatorios de reimportar; 0 los desactiva. Por defecto, 30. */
export function recordatorioDias(config: Config): number {
  const n = Number(config?.[IMPORT_REMINDER_KEY])
  return RECORDATORIO_OPCIONES.some(o => o.value === n) && config?.[IMPORT_REMINDER_KEY] !== undefined ? n : 30
}
