import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { BackupSnapshot } from '../../../api/backup'
import { backupApi } from '../../../api/backup'
import { ConfirmDialog } from '../../../components/ConfirmDialog'
import { Button } from '../../../components/ui'
import { useToast } from '../../../hooks/useToast'
import { formatBackupDate } from '../../../utils/backupFile'
import { SnapshotDelete } from './SnapshotDelete'
import { operacionesDeCopia, origenDeCopia } from './copiasPrevias'

// Las copias previas anteriores a la más reciente (#864), con fecha, origen y
// recuento, y la opción de eliminarlas una a una o todas (hay más de una).
export function SnapshotList({ snapshots, total }: { snapshots: readonly BackupSnapshot[]; total: number }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  async function removeAll() {
    setConfirming(false)
    setBusy(true)
    try {
      const { deleted } = await backupApi.deleteAllSnapshots()
      toast.success(deleted === 1 ? 'Copia previa eliminada' : `${deleted} copias previas eliminadas`)
    } catch (err) {
      toast.fail('No se pudieron eliminar las copias previas', err)
    } finally {
      setBusy(false)
      await queryClient.invalidateQueries({ queryKey: ['backup-snapshots'] })
    }
  }

  return (
    <div className="space-y-2">
      <ul aria-label="Otras copias previas" className="divide-y divide-border/50 rounded-xl border border-border">
        {snapshots.map(s => (
          <li key={s.id} data-copia-previa={s.id} className="flex items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm">{formatBackupDate(s.created_at)}</p>
              <p className="text-xs text-fg-subtle">Guardada {origenDeCopia(s)}, con {operacionesDeCopia(s)}.</p>
            </div>
            <SnapshotDelete snapshot={s} />
          </li>
        ))}
      </ul>
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setConfirming(true)} loading={busy}>
          Eliminar todas las copias previas
        </Button>
      </div>
      {confirming && (
        <ConfirmDialog danger title="Eliminar las copias previas"
          message="Se borran de la base de datos todas las copias previas guardadas. No se podrá volver a ninguna. Los datos actuales no cambian."
          confirmLabel={`Eliminar ${total} copias previas`} onConfirm={() => void removeAll()} onCancel={() => setConfirming(false)} />
      )}
    </div>
  )
}
