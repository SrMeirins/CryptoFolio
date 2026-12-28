import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { BackupSnapshot } from '../../../api/backup'
import { backupApi } from '../../../api/backup'
import { ConfirmDialog } from '../../../components/ConfirmDialog'
import { Button } from '../../../components/ui'
import { useToast } from '../../../hooks/useToast'
import { formatBackupDate } from '../../../utils/backupFile'
import { SnapshotDelete } from './SnapshotDelete'
import { guardadaPor, operacionesDeCopia } from './copiasPrevias'
import { AVISO_SIN_DESHACER } from './textos'

// Las copias previas anteriores a la más reciente (#864), con fecha, origen y
// recuento, y la opción de eliminarlas una a una o todas (hay más de una).
export function SnapshotList({ snapshots, total, busy, onBusy }: { snapshots: readonly BackupSnapshot[]; total: number; busy: boolean; onBusy: (v: boolean) => void }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)

  async function removeAll() {
    setConfirming(false)
    onBusy(true)
    try {
      const { deleted } = await backupApi.deleteAllSnapshots()
      toast.success(deleted === 1 ? 'Copia previa eliminada' : `${deleted} copias previas eliminadas`)
    } catch (err) {
      toast.fail('No se pudieron eliminar las copias previas', err)
    } finally {
      onBusy(false)
      await queryClient.invalidateQueries({ queryKey: ['backup-snapshots'] })
    }
  }

  return (
    <div className="space-y-2">
      <h3 id="copias-previas-anteriores" className="text-xs font-medium text-fg-subtle">Copias previas anteriores</h3>
      <ul aria-labelledby="copias-previas-anteriores" className="divide-y divide-border/50 rounded-xl border border-border">
        {snapshots.map(s => (
          <li key={s.id} data-copia-previa={s.id} className="flex items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm">{formatBackupDate(s.created_at)}</p>
              <p className="text-xs text-fg-subtle">{guardadaPor(s)}, con {operacionesDeCopia(s)}.</p>
            </div>
            <SnapshotDelete snapshot={s} disabled={busy} />
          </li>
        ))}
      </ul>
      <div className="flex justify-end">
        <Button size="sm" variant="danger" onClick={() => setConfirming(true)} loading={busy}>
          Eliminar todas las copias previas
        </Button>
      </div>
      {confirming && (
        <ConfirmDialog danger title="Eliminar las copias previas"
          message={`Se borran de la base de datos todas las copias previas guardadas. No se podrá volver a ninguna. Los datos actuales no cambian. ${AVISO_SIN_DESHACER}`}
          confirmLabel={`Eliminar ${total} copias previas`} onConfirm={() => void removeAll()} onCancel={() => setConfirming(false)} />
      )}
    </div>
  )
}
