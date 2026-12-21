import { useNavigate } from 'react-router-dom'
import { X, CheckCircle, History } from 'lucide-react'
import type { ManualTxPreview, OperationType } from '../api/portfolio'
import type { WizardResult } from './OperationWizard'
import { useWalletsQuery } from '../hooks/useWallets'
import { conSigno, construirResumen, TRASLADA_LOTES, type Tono } from './nuevaOperacion/resumenVivoLogic'
import { Button, iconButtonClasses } from './ui'

const COLOR: Record<Tono, string> = { positivo: 'text-positive-ink', negativo: 'text-negative-ink', neutro: 'text-fg' }

/**
 * Pantalla final de «Nueva operación» (#551): el efecto de esta operación (lo que
 * entra y sale y su ganancia o pérdida, la que calculó la confirmación), un
 * acceso a Historial y «Añadir otra» como acción secundaria. Sin los totales
 * globales del recálculo, que no son de esta operación.
 */
export function ManualTxDoneScreen({ isEditMode, preview, wizardResult, tipo, fifoFallo, avisos = [], onClose, onAddAnother }: {
  isEditMode: boolean
  preview: ManualTxPreview | null
  wizardResult: WizardResult
  tipo?: OperationType
  /** La operación se guardó pero el recálculo de los lotes falló. */
  fifoFallo: boolean
  /** Algo que revisar en la operación guardada (#704), p. ej. una comisión mayor que lo cobrado. */
  avisos?: readonly string[]
  onClose: () => void
  onAddAnother?: () => void
}) {
  const navigate = useNavigate()
  const wallets = useWalletsQuery()
  const nombreWallet = (id: string) => wallets.find(w => w.id === id)?.name ?? null
  const resumen = tipo ? construirResumen({ tipo, campos: wizardResult.fields, preview, calculando: false, saldo: null, nombreWallet }) : null
  const lineas = resumen?.cartera.filter(l => ['Entra', 'Sale'].includes(l.etiqueta) || l.principal) ?? []
  const g = preview?.efecto?.consumos.some(c => c.tipoFiscal !== 'NONE') ? preview.efecto.gananciaPerdidaEur : null

  return (
    <>
      <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
        <h2 className="font-semibold text-lg">{isEditMode ? 'Operación actualizada' : 'Operación guardada'}</h2>
        <button type="button" onClick={onClose} aria-label="Cerrar" className={iconButtonClasses('sm', false, 'min-w-8 min-h-8 max-sm:min-w-11 max-sm:min-h-11')}>
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-6 flex flex-col items-center justify-center gap-4 text-center">
        <div className="w-12 h-12 rounded-full bg-positive/10 border border-positive/30 flex items-center justify-center">
          <CheckCircle size={22} aria-hidden="true" className="text-positive" />
        </div>
        <div className="space-y-1">
          <p className="text-lg font-medium text-fg">{tipo ? `${tipo.label}: ` : ''}operación {isEditMode ? 'actualizada' : 'guardada'}</p>
          {fifoFallo && <p className="text-sm text-warning-ink">Los lotes no se pudieron recalcular: hazlo en Ajustes, Datos, Mantenimiento.</p>}
          {avisos.map(a => <p key={a} className="text-sm text-warning-ink">{a}</p>)}
        </div>

        {(lineas.length > 0 || g !== null) && (
          <section aria-label="Efecto de esta operación" className="w-full max-w-sm rounded-xl border border-border bg-background-tertiary/50 p-4 space-y-2 text-left">
            {lineas.length > 0 && (
              <ul className="space-y-0.5">
                {lineas.map(l => (
                  <li key={l.etiqueta + l.valor} className="flex flex-wrap items-baseline gap-x-2">
                    <span className={`mono text-lg font-semibold ${COLOR[l.tono]}`}>{l.valor}</span>
                    {l.nota && <span className="text-sm text-fg-muted">{l.nota}</span>}
                    {l.principal && <span className="text-sm text-fg-muted">{l.etiqueta.toLowerCase()}</span>}
                  </li>
                ))}
              </ul>
            )}
            {/* Con una pérdida no computable (#708): lo que computa y lo que no, como el resumen vivo. */}
            {g !== null && resumen && preview?.efecto?.consumos.some(c => c.tipoFiscal === 'NO_COMPUTABLE') ? (
              <div className="border-t border-border pt-2 text-sm text-fg-muted space-y-1">
                <p className="flex items-baseline justify-between gap-3">
                  {resumen.fiscal.titulo}
                  <span className={`mono text-lg font-semibold ${COLOR[resumen.fiscal.tono]}`}>{resumen.fiscal.valor}</span>
                </p>
                <p>{resumen.fiscal.detalle}</p>
              </div>
            ) : g !== null && (
              <p className="flex items-baseline justify-between gap-3 border-t border-border pt-2 text-sm text-fg-muted">
                {tipo && TRASLADA_LOTES.has(tipo.id) ? 'Ganancia o pérdida de la comisión' : 'Ganancia o pérdida'}
                <span className={`mono text-lg font-semibold ${g > 0.004 ? COLOR.positivo : g < -0.004 ? COLOR.negativo : COLOR.neutro}`}>{conSigno(g)}</span>
              </p>
            )}
          </section>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4 border-t border-border shrink-0">
        {onAddAnother ? <Button variant="ghost" onClick={onAddAnother}>Añadir otra</Button> : <span />}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" icon={<History size={14} aria-hidden="true" />} onClick={() => { onClose(); navigate('/history') }}>Ver en Historial</Button>
          <Button variant="primary" onClick={onClose}>Cerrar</Button>
        </div>
      </div>
    </>
  )
}
