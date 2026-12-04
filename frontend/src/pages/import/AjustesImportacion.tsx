import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Dropdown, Switch, QueryError } from '../../components/ui'
import { portfolioApi } from '../../api/portfolio'
import { backupApi } from '../../api/backup'
import { useSettingFeedback } from '../../hooks/useSettingFeedback'
import { useToast } from '../../hooks/useToast'
import { SavedMark } from '../settings/SavedMark'
import { failure } from '../../utils/queryFailure'
import {
  IMPORT_BACKUP_KEY, IMPORT_REMINDER_KEY, RECORDATORIO_OPCIONES, copiaPrevia, recordatorioDias,
} from '../../utils/ajustesImportacion'

// Ajustes de Importar (#550): copia de seguridad previa y recordatorio de reimportar.
// Los mismos controles en Importar (Más opciones) y en Ajustes (Datos); se guardan al
// momento, con Deshacer.

function Fila({ titulo, ayuda, htmlFor, marca, children }: { titulo: string; ayuda: string; htmlFor?: string; marca: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-b border-border/50 last:border-0 flex-wrap">
      <div className="min-w-0 flex-1">
        {htmlFor ? <label htmlFor={htmlFor} className="text-sm font-medium">{titulo}</label> : <p className="text-sm font-medium">{titulo}</p>}
        <p className="text-sm text-fg-muted mt-0.5">{ayuda}</p>
      </div>
      <div className="flex items-center gap-3">{marca}{children}</div>
    </div>
  )
}

export function AjustesImportacion({ idPrefix }: { idPrefix: string }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const { saved, confirm } = useSettingFeedback()
  const configQ = useQuery({ queryKey: ['config'], queryFn: portfolioApi.getConfig })
  const copiasQ = useQuery({ queryKey: ['backup-auto'], queryFn: backupApi.auto })
  const config = configQ.data
  const copiasDisponibles = copiasQ.data?.available ?? true
  // Valor guardado en el momento de aplicar (Deshacer llega más tarde).
  const actual = () => queryClient.getQueryData<Record<string, string>>(['config'])

  async function guardar(key: string, value: string, mensaje: string, previo: string, deshacer = true) {
    try {
      await portfolioApi.setConfig(key, value)
      await queryClient.invalidateQueries({ queryKey: ['config'] })
      // El recordatorio aparece o desaparece en la campana al cambiar el plazo.
      await queryClient.invalidateQueries({ queryKey: ['notifications'] })
      confirm(key, mensaje, deshacer ? () => void guardar(key, previo, 'Valor anterior restaurado', value, false) : undefined)
    } catch (e) {
      toast.fail('No se pudo guardar', e)
    }
  }

  const fallo = failure(configQ)
  const dias = recordatorioDias(config)
  return (
    <div>
      {fallo && <QueryError what="los ajustes de importación" error={fallo.error} onRetry={fallo.retry} className="mb-3 rounded-xl border border-border" />}
      <Fila titulo="Copia de seguridad antes de importar" htmlFor={`${idPrefix}-copia`}
        ayuda={copiasDisponibles
          ? 'Guarda una copia cifrada de tus datos justo antes de importar. Si algo sale mal, puedes volver atrás desde Ajustes, Datos.'
          : 'Este equipo no tiene copias configuradas, así que ahora no se puede hacer. Se importará igualmente. Cómo activarlas: Ajustes, Datos.'}
        marca={<SavedMark stamp={saved} id={IMPORT_BACKUP_KEY} />}>
        <Switch id={`${idPrefix}-copia`} checked={copiaPrevia(config)} disabled={!!fallo}
          onChange={on => void guardar(IMPORT_BACKUP_KEY, String(on), on ? 'Copia previa activada' : 'Copia previa desactivada', String(copiaPrevia(actual())))} />
      </Fila>
      <Fila titulo="Recordarme importar de nuevo"
        ayuda="Un aviso en la campana cuando pasa este tiempo desde tu última importación. Puedes silenciarlo como cualquier aviso."
        marca={<SavedMark stamp={saved} id={IMPORT_REMINDER_KEY} />}>
        <Dropdown label="Recordatorio de reimportar" value={dias} disabled={!!fallo}
          options={RECORDATORIO_OPCIONES.map(o => ({ value: o.value, label: o.label }))}
          onChange={v => void guardar(IMPORT_REMINDER_KEY, String(v),
            v === 0 ? 'Recordatorio desactivado' : `Recordatorio cada ${v} días`, String(recordatorioDias(actual())))} />
      </Fila>
    </div>
  )
}
