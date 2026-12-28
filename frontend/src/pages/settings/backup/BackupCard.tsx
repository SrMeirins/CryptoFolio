import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ShieldCheck } from 'lucide-react'
import { backupApi } from '../../../api/backup'
import { SettingsCard } from '../SettingsCard'
import { BackupExport } from './BackupExport'
import { BackupRestore } from './BackupRestore'
import { PreviousState } from './PreviousState'
import { SnapshotList } from './SnapshotList'
import { QueryError } from '../../../components/ui'
import { failure } from '../../../utils/queryFailure'

// Copias de seguridad en Datos (#453): exportar, restaurar y, si se ha
// restaurado alguna, volver al estado de antes o eliminar las copias previas (#864).
export function BackupCard({ index = 0 }: { index?: number }) {
  const snapshotsQ = useQuery({ queryKey: ['backup-snapshots'], queryFn: backupApi.snapshots })
  const { data: snapshots = [] } = snapshotsQ
  const [borrandoTodas, setBorrandoTodas] = useState(false)
  // Fallo de sus consultas (#498): se dice en la tarjeta, con Reintentar.
  const fallo = failure(snapshotsQ)
  return (
    <SettingsCard index={index} icon={ShieldCheck} title="Copias de seguridad"
      description="Todo lo que no se puede recalcular: operaciones, filas originales de los CSV, wallets y direcciones, activos, ajustes y datos fiscales. Las cachés de precios, los lotes FIFO y las claves de API no se incluyen.">
      {fallo && <QueryError what="el estado anterior guardado" error={fallo.error} onRetry={fallo.retry} className="mb-3 rounded-xl border border-border" />}
      <BackupExport />
      <div className="pt-4 border-t border-border/50">
        <BackupRestore />
      </div>
      {snapshots[0] && <PreviousState snapshot={snapshots[0]} borrandoTodas={borrandoTodas} />}
      {snapshots.length > 1 && <SnapshotList snapshots={snapshots.slice(1)} total={snapshots.length} busy={borrandoTodas} onBusy={setBorrandoTodas} />}
    </SettingsCard>
  )
}
