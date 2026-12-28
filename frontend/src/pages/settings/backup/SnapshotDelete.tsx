import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { backupApi, type BackupSnapshot } from '../../../api/backup'
import { ConfirmDialog } from '../../../components/ConfirmDialog'
import { IconButton } from '../../../components/ui'
import { useToast } from '../../../hooks/useToast'
import { formatBackupDate } from '../../../utils/backupFile'
import { etiquetaDeCopia } from './copiasPrevias'
import { AVISO_SIN_DESHACER } from './textos'

// Eliminar una copia previa de la base de datos (#864), tras confirmar. No
// toca los datos actuales: solo borra el estado guardado. La más reciente es
// la que usan los «Deshacer» de restaurar, borrar y corregir la zona horaria:
// la confirmación lo avisa.
export function SnapshotDelete({ snapshot, masReciente = false, disabled = false }: { snapshot: BackupSnapshot; masReciente?: boolean; disabled?: boolean }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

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
      <IconButton label={`Eliminar la copia previa ${etiquetaDeCopia(snapshot)}`} tone="danger" disabled={busy || disabled} aria-busy={busy || undefined}
        icon={<Trash2 size={14} aria-hidden="true" />} onClick={() => setConfirming(true)} />
      {confirming && (
        <ConfirmDialog danger title="Eliminar la copia previa"
          message={`Se borra de la base de datos el estado guardado el ${formatBackupDate(snapshot.created_at)}. No se podrá volver a él. Los datos actuales no cambian.${masReciente ? ` ${AVISO_SIN_DESHACER}` : ''}`}
          confirmLabel="Eliminar la copia" onConfirm={() => void remove()} onCancel={() => setConfirming(false)} />
      )}
    </>
  )
}
