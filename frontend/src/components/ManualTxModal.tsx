import { useState, useId } from 'react'
import { useQuery } from '@tanstack/react-query'
import { X, AlertTriangle, CheckCircle, ChevronLeft } from 'lucide-react'
import { OperationWizard, type WizardResult } from './OperationWizard'
import { portfolioApi, type ManualTxPreview, type Transaction, type FifoRunResult } from '../api/portfolio'
import { useToast } from '../hooks/useToast'
import { ManualTxPreviewPanel } from './ManualTxPreviewPanel'
import { ManualTxDoneScreen } from './ManualTxDoneScreen'
import { ImportEditNotice } from './ImportEditNotice'
import { buildTxData, txToInitialValues } from './manualTxData'
import { recordar } from './nuevaOperacion/recordar'
import { Button, iconButtonClasses, Modal, Skeleton, SkeletonGroup } from './ui'

interface ManualTxModalProps {
  onClose: () => void
  onSuccess: () => void
  transaction?: Transaction
}

type Step = 'wizard' | 'preview' | 'saving' | 'done'

export function ManualTxModal({ onClose, onSuccess, transaction }: ManualTxModalProps) {
  const toast = useToast()
  const isEditMode = !!transaction
  const [step, setStep]             = useState<Step>('wizard')
  const [wizardResult, setWizardResult] = useState<WizardResult | null>(null)
  const [preview, setPreview]       = useState<ManualTxPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [error, setError]           = useState<string | null>(null)
  const [fifoStats, setFifoStats]   = useState<FifoRunResult | null>(null)

  const titleId   = useId()
  // Catálogo ya cargado por el asistente: el tipo elegido, para el resumen de la confirmación.
  // consulta de fondo (#498): sin ella la confirmación sale igual, solo sin el resumen del tipo.
  const catalogQ = useQuery({ queryKey: ['operation-catalog'], queryFn: portfolioApi.getCatalog })
  const tipoElegido = catalogQ.data?.operations.find(o => o.id === wizardResult?.operationTypeId)
  // Escape cierra igual que la X (decisión del usuario): el riesgo de
  // perder el progreso del wizard ya existe hoy con la X/Cancelar, Escape
  // no añade ningún riesgo nuevo que no pueda darse ya con un click.

  const initialValues = transaction ? txToInitialValues(transaction) : undefined
  // Editar una importada (#378): se avisa del archivo y de que se puede restaurar.
  const importNotice = transaction && !transaction.manually_added ? <ImportEditNotice tx={transaction} /> : null

  async function handleWizardComplete(result: WizardResult) {
    setWizardResult(result)
    setStep('preview')
    setPreviewLoading(true)
    setError(null)

    try {
      const data = buildTxData(result, transaction)
      const prev = await portfolioApi.previewManualTx(data)
      setPreview(prev)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPreviewLoading(false)
    }
  }

  async function handleConfirm() {
    if (!wizardResult) return
    setStep('saving')
    setError(null)

    try {
      const data = buildTxData(wizardResult, transaction)
      const result = isEditMode && transaction
        ? await portfolioApi.updateManualTx(transaction.id, data)
        : await portfolioApi.createManualTx(data)

      if (result.fifo) setFifoStats(result.fifo)
      // Operación nueva guardada: sus wallets y su comisión se proponen la próxima vez (#551).
      if (!isEditMode) recordar(wizardResult.operationTypeId, wizardResult.fields)
      setStep('done')
      onSuccess()

      // La pantalla final ya muestra que se guardó: solo se avisa si falló el recálculo del FIFO.
      if (result.fifoError) {
        // success:true en la respuesta HTTP pero el recálculo FIFO ha
        // fallado (backend/src/routes/transactions.ts): la transacción se
        // guardó, pero lotes y ganancias pueden estar desactualizados hasta
        // recalcular a mano. Antes este caso se perdía en silencio.
        toast.warning(isEditMode ? 'Operación actualizada' : 'Operación guardada', 'Guardada, pero no se pudo recalcular el FIFO. Ejecútalo en Ajustes, Datos, Mantenimiento.')
      }
    } catch (e) {
      setError((e as Error).message)
      setStep('preview')
    }
  }

  return (
    <Modal onClose={onClose} labelledBy={titleId} size="xl" closeOnOverlay={false}>

        {step === 'wizard' && (
          <OperationWizard
            titleId={titleId}
            notice={importNotice}
            initialValues={wizardResult ? { operationTypeId: wizardResult.operationTypeId, fields: wizardResult.fields } : initialValues}
            original={transaction}
            onComplete={handleWizardComplete}
            onCancel={onClose}
          />
        )}

        {(step === 'preview' || step === 'saving') && wizardResult && (
          <>
            <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
              <div>
                <h2 id={titleId} className="font-semibold text-xl">{isEditMode ? 'Confirmar edición' : 'Confirmar operación'}</h2>
                {importNotice}
              </div>
              <button type="button" onClick={onClose} aria-label="Cerrar" className={iconButtonClasses('sm')}>
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">

              {previewLoading ? (
                <SkeletonGroup label="Calculando el impacto fiscal" className="space-y-3">
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-24 w-full" />
                </SkeletonGroup>
              ) : preview ? (
                <ManualTxPreviewPanel preview={preview} wizardResult={wizardResult} tipo={tipoElegido} />
              ) : null}

              {error && (
                <div className="flex items-start gap-2 p-3 bg-negative/10 border border-negative/20 rounded-lg text-base text-negative-ink">
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  {error}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between px-6 py-4 border-t border-border shrink-0">
              <button
                type="button"
                onClick={() => setStep('wizard')}
                className="flex items-center gap-1 text-base whitespace-nowrap text-fg-muted hover:text-fg transition-colors rounded-lg px-1 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand"
              >
                <ChevronLeft size={16} aria-hidden="true" />
                {isEditMode ? 'Volver a editar' : <>Volver<span className="max-sm:sr-only"> al formulario</span></>}
              </button>
              <Button variant="accion" size="lg" onClick={handleConfirm} disabled={previewLoading} loading={step === 'saving'}
                icon={<CheckCircle size={14} aria-hidden="true" />}>
                {step === 'saving'
                  ? (isEditMode ? 'Actualizando y recalculando FIFO...' : 'Guardando y recalculando FIFO...')
                  : (isEditMode ? 'Confirmar y actualizar' : 'Confirmar y guardar')}
              </Button>
            </div>
          </>
        )}

        {step === 'done' && (
          <ManualTxDoneScreen
            fifoStats={fifoStats}
            isEditMode={isEditMode}
            onClose={onClose}
            onAddAnother={isEditMode ? undefined : () => {
              setStep('wizard')
              setPreview(null)
              setWizardResult(null)
              setFifoStats(null)
            }}
          />
        )}
    </Modal>
  )
}
