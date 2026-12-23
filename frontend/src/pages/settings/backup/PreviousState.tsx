import { useState } from 'react'
import { History } from 'lucide-react'
import type { BackupSnapshot } from '../../../api/backup'
import { ConfirmDialog } from '../../../components/ConfirmDialog'
import { Button } from '../../../components/ui'
import { formatNumber } from '../../../utils/format'
import { formatBackupDate } from '../../../utils/backupFile'
import { useRevertSnapshot } from './useRevertSnapshot'
import { useRecalculo } from '../../../hooks/useRecalculo'
import { ESPERA_RECALCULO } from './textos'

// El estado guardado antes de la última restauración (#453), con la opción
// de volver a él. Solo aparece si hay alguno.
export function PreviousState({ snapshot }: { snapshot: BackupSnapshot }) {
  const { reverting, revert } = useRevertSnapshot()
  const [confirming, setConfirming] = useState(false)
  const { enCurso } = useRecalculo()
  const ops = snapshot.counts.transactions ?? 0

  return (
    <div className="flex items-center justify-between gap-3 flex-wrap pt-3 border-t border-border/50">
      <div>
        <p className="text-sm font-medium flex items-center gap-1.5"><History size={13} aria-hidden="true" className="text-fg-subtle" /> Estado anterior</p>
        <p className="text-xs text-fg-subtle mt-0.5">
          Guardado el {formatBackupDate(snapshot.created_at)} antes de restaurar o de borrar los datos, con {formatNumber(ops, 0)} {ops === 1 ? 'operación' : 'operaciones'}.{enCurso && ` ${ESPERA_RECALCULO}`}
        </p>
      </div>
      <Button onClick={() => setConfirming(true)} loading={reverting} disabled={enCurso}>
        {reverting ? 'Volviendo...' : 'Volver al estado anterior'}
      </Button>
      {confirming && (
        <ConfirmDialog danger title="Volver al estado anterior"
          message={`Los datos actuales se sustituirán por los guardados el ${formatBackupDate(snapshot.created_at)}. Si quieres conservarlos, exporta antes una copia.`}
          confirmLabel="Volver al estado anterior" onConfirm={() => { setConfirming(false); void revert(snapshot.id) }} onCancel={() => setConfirming(false)} />
      )}
    </div>
  )
}
