import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, RotateCcw, Loader2 } from 'lucide-react'
import { backupApi, type AutoBackupFile } from '../../../api/backup'
import { ConfirmDialog } from '../../../components/ConfirmDialog'
import { iconButtonClasses, NotApplicable } from '../../../components/ui'
import { useToast } from '../../../hooks/useToast'
import { formatBackupDate, formatBytes } from '../../../utils/backupFile'
import { AutoBackupDownload } from './AutoBackupDownload'
import { useRevertSnapshot } from './useRevertSnapshot'
import { recalculoEnCurso, useRecalculo } from '../../../hooks/useRecalculo'
import { ESPERA_RECALCULO, MENSAJE_EN_CURSO } from './textos'

// Lista de copias automáticas (#454), de la más reciente a la más antigua:
// descargar (recifrada con contraseña) o restaurar tras confirmar.
export function AutoBackupList({ files }: { files: readonly AutoBackupFile[] }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const { revert } = useRevertSnapshot()
  const { enCurso } = useRecalculo()
  const [downloading, setDownloading] = useState<AutoBackupFile | null>(null)
  const [restoring, setRestoring] = useState<AutoBackupFile | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function restore(file: AutoBackupFile) {
    setRestoring(null)
    setBusy(file.name)
    try {
      const result = await backupApi.autoRestore(file.name)
      await queryClient.invalidateQueries({ refetchType: 'all' })
      const enCursoAhora = recalculoEnCurso(queryClient)
      toast.addToast({
        type: 'success', title: 'Copia restaurada',
        message: enCursoAhora ? MENSAJE_EN_CURSO : undefined,
        action: enCursoAhora ? undefined : { label: 'Deshacer', onClick: () => void revert(result.snapshotId) },
      })
    } catch (err) {
      toast.fail('No se pudo restaurar', err)
    } finally {
      setBusy(null)
    }
  }

  if (files.length === 0) return <NotApplicable>Aún no hay copias automáticas.</NotApplicable>

  return (
    <>
      {enCurso && <p className="text-xs text-fg-subtle">{ESPERA_RECALCULO}</p>}
      <ul aria-label="Copias automáticas" className="divide-y divide-border/50 rounded-xl border border-border">
        {files.map((f, i) => (
          <li key={f.name} data-copia={f.name} className="flex items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm">
                {formatBackupDate(f.created_at)}
                {i === 0 && <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded-md bg-brand/10 text-brand-ink">Última</span>}
              </p>
              <p className="text-xs text-fg-subtle mono">{formatBytes(f.size)}</p>
            </div>
            <div className="flex items-center gap-0.5">
              <button type="button" onClick={() => setDownloading(f)} disabled={busy !== null}
                aria-label={`Descargar la copia del ${formatBackupDate(f.created_at)}`} className={iconButtonClasses('md')}>
                <Download size={14} aria-hidden="true" />
              </button>
              <button type="button" onClick={() => setRestoring(f)} disabled={busy !== null || enCurso} aria-busy={busy === f.name || undefined}
                aria-label={`Restaurar la copia del ${formatBackupDate(f.created_at)}`} className={iconButtonClasses('md', false, '', 'danger')}>
                {busy === f.name ? <Loader2 size={14} aria-hidden="true" className="animate-spin" /> : <RotateCcw size={14} aria-hidden="true" />}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {downloading && <AutoBackupDownload name={downloading.name} createdAt={downloading.created_at} onClose={() => setDownloading(null)} />}
      {restoring && (
        <ConfirmDialog danger title="Restaurar la copia automática"
          message={`Se sustituirán todos los datos por los de la copia del ${formatBackupDate(restoring.created_at)}. Antes se guarda el estado actual y podrás volver a él.`}
          confirmLabel="Restaurar la copia" onConfirm={() => void restore(restoring)} onCancel={() => setRestoring(null)} />
      )}
    </>
  )
}
