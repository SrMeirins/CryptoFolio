import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { backupApi, type BackupSnapshot } from '../../../api/backup'
import { ConfirmDialog } from '../../../components/ConfirmDialog'
import { iconButtonClasses } from '../../../components/ui'
import { useToast } from '../../../hooks/useToast'
import { formatBackupDate } from '../../../utils/backupFile'

// Eliminar una copia previa de la base de datos (#864), tras confirmar. No
// toca los datos actuales: solo borra el estado guardado.
export function SnapshotDelete({ snapshot }: { snapshot: BackupSnapshot }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const fecha = formatBackupDate(snapshot.created_at)

  async function remove() {
    setConfirming(false)
    setBusy(true)
    try {
      await backupApi.deleteSnapshot(snapshot.id)
      toast.success('Copia previa eliminada')
    } catch (err) {
      toast.fail('No se pudo eliminar la copia previa', err)
    } finally {
      setBusy(false)
      await queryClient.invalidateQueries({ queryKey: ['backup-snapshots'] })
    }
  }

  return (
    <>
      <button type="button" onClick={() => setConfirming(true)} disabled={busy} aria-busy={busy || undefined}
        aria-label={`Eliminar la copia previa del ${fecha}`} className={iconButtonClasses('md', false, '', 'danger')}>
        <Trash2 size={14} aria-hidden="true" />
      </button>
      {confirming && (
        <ConfirmDialog danger title="Eliminar la copia previa"
          message={`Se borra de la base de datos el estado guardado el ${fecha}. No se podrá volver a él. Los datos actuales no cambian.`}
          confirmLabel="Eliminar la copia" onConfirm={() => void remove()} onCancel={() => setConfirming(false)} />
      )}
    </>
  )
}
