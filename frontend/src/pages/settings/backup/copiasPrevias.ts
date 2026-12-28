import type { BackupSnapshot } from '../../../api/backup'
import { formatNumber } from '../../../utils/format'
import { ORIGEN_COPIA_PREVIA, ORIGEN_DESCONOCIDO } from './textos'

// Textos de una copia previa en la lista de Copias de seguridad (#864).
export function origenDeCopia(s: BackupSnapshot): string {
  return s.origen ? ORIGEN_COPIA_PREVIA[s.origen] : ORIGEN_DESCONOCIDO
}

export function operacionesDeCopia(s: BackupSnapshot): string {
  const n = s.counts.transactions ?? 0
  return `${formatNumber(n, 0)} ${n === 1 ? 'operación' : 'operaciones'}`
}
