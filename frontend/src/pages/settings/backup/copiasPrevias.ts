import type { BackupSnapshot } from '../../../api/backup'
import { formatNumber } from '../../../utils/format'
import { formatBackupDate } from '../../../utils/backupFile'
import { ORIGEN_COPIA_PREVIA, ORIGEN_DESCONOCIDO } from './textos'

// Textos de una copia previa en la lista de Copias de seguridad (#864).

/** «antes de borrar todos los datos», o null en las guardadas antes de registrar el origen. */
export function origenDeCopia(s: BackupSnapshot): string | null {
  return s.origen ? ORIGEN_COPIA_PREVIA[s.origen] : null
}

/** «Guardada antes de borrar todos los datos» o «Guardada sin origen registrado». */
export function guardadaPor(s: BackupSnapshot): string {
  const o = origenDeCopia(s)
  return o ? `Guardada ${o}` : ORIGEN_DESCONOCIDO
}

export function operacionesDeCopia(s: BackupSnapshot): string {
  const n = s.counts.transactions ?? 0
  return `${formatNumber(n, 0)} ${n === 1 ? 'operación' : 'operaciones'}`
}

/** Nombre accesible de una copia: la fecha llega al minuto, así que se añade el origen (#495). */
export function etiquetaDeCopia(s: BackupSnapshot): string {
  const o = origenDeCopia(s)
  return `del ${formatBackupDate(s.created_at)}, guardada ${o ?? 'sin origen registrado'}`
}
