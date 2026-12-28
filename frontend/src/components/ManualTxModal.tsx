import { useState, useId, useCallback, useRef, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { X, AlertTriangle, CheckCircle, ChevronLeft, RotateCw } from 'lucide-react'
import { OperationWizard, type WizardResult } from './OperationWizard'
import { portfolioApi, type ManualTxPreview, type Transaction } from '../api/portfolio'
import { ManualTxPreviewPanel } from './ManualTxPreviewPanel'
import { ManualTxDoneScreen } from './ManualTxDoneScreen'
import { ImportEditNotice } from './ImportEditNotice'
import { buildTxData, txToInitialValues } from './manualTxData'
import { recordar } from './nuevaOperacion/recordar'
import { claveSimulacion, payloadSimulacion, pedirSimulacion, reintentarSustituida, SIMULACION_TARDIA, SIMULACION_VIGENTE_MS, SimulacionTardia } from './nuevaOperacion/useSimulacion'
import { errorGuardado, type ErrorGuardado } from './nuevaOperacion/errores'
import { recalculoProgramado } from '../hooks/useRecalculo'
import { ClavesDeAlta } from '../utils/claveIdempotencia'
import { TACTIL } from './nuevaOperacion/estilos'
import { Button, iconButtonClasses, Modal, Skeleton, SkeletonGroup } from './ui'

interface ManualTxModalProps {
  onClose: () => void
  onSuccess: () => void
  transaction?: Transaction
}

type Step = 'wizard' | 'preview' | 'saving' | 'done'

const CERRAR = iconButtonClasses('sm', false, 'min-w-8 min-h-8 max-sm:min-w-11 max-sm:min-h-11')

export function ManualTxModal({ onClose, onSuccess, transaction }: ManualTxModalProps) {
  const queryClient = useQueryClient()
  const isEditMode = !!transaction
  const [step, setStep]             = useState<Step>('wizard')
  const [wizardResult, setWizardResult] = useState<WizardResult | null>(null)
  const [preview, setPreview]       = useState<ManualTxPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [error, setError]           = useState<ErrorGuardado | null>(null)
  const [errorPreview, setErrorPreview] = useState<string | null>(null)
  // Operación guardada: la pantalla final pide sus avisos cuando acaba el recálculo (#713).
  const [guardadaId, setGuardadaId] = useState<string | null>(null)
  // Clave de idempotencia del alta (#713): la misma mientras no cambien los datos, también al volver atrás y confirmar de nuevo.
  const [claves] = useState(() => new ClavesDeAlta())
  // Descarte (#551): Escape, clic fuera, la X o Cancelar piden confirmación si hay algo escrito.
  const [cambios, setCambios]       = useState(false)
  const [confirmando, setConfirmando] = useState(false)

  const titleId   = useId()
  // Catálogo ya cargado por el asistente: el tipo elegido, para el resumen de la confirmación.
  // consulta de fondo (#498): sin ella la confirmación sale igual, solo sin el resumen del tipo.
  const catalogQ = useQuery({ queryKey: ['operation-catalog'], queryFn: portfolioApi.getCatalog })
  const tipoElegido = catalogQ.data?.operations.find(o => o.id === wizardResult?.operationTypeId)

  const initialValues = transaction ? txToInitialValues(transaction) : undefined
  // Editar una importada (#378): se avisa del archivo y de que se puede restaurar.
  const importNotice = transaction && !transaction.manually_added ? <ImportEditNotice tx={transaction} /> : null

  const antesDeConfirmar = useRef<HTMLElement | null>(null)
  const hayAlgoQuePerder = (step === 'wizard' && cambios) || step === 'preview'
  function intentarCerrar() {
    if (confirmando) { setConfirmando(false); return }
    if (step === 'saving') return
    if (hayAlgoQuePerder) { antesDeConfirmar.current = document.activeElement as HTMLElement | null; setConfirmando(true); return }
    onClose()
  }
  const onCambios = useCallback((hay: boolean) => setCambios(hay), [])
  // Con la confirmación de descarte abierta, el resto del diálogo queda inerte (sin foco ni clic).
  const contenido = useRef<HTMLDivElement>(null)
  useEffect(() => {
    contenido.current?.toggleAttribute('inert', confirmando)
    // Al cerrar la confirmación («Seguir editando», clic o Escape) el foco vuelve a donde estaba.
    if (!confirmando && antesDeConfirmar.current) { antesDeConfirmar.current.focus(); antesDeConfirmar.current = null }
  }, [confirmando])

  async function handleWizardComplete(result: WizardResult) {
    setWizardResult(result)
    setStep('preview')
    setPreviewLoading(true)
    setError(null)
    setErrorPreview(null)

    try {
      // La misma simulación que el resumen en vivo: si los datos no cambiaron, se reutiliza sin repetir el motor (#551).
      const json = JSON.stringify(payloadSimulacion(result.operationTypeId, result.fields, transaction))
      const prev = await queryClient.fetchQuery({ queryKey: claveSimulacion(json), queryFn: ({ signal }) => pedirSimulacion(json, undefined, signal), staleTime: SIMULACION_VIGENTE_MS, retry: reintentarSustituida, retryDelay: 300 })
      setPreview(prev)
    } catch (e) {
      // La simulación tarda (#866): se confirma igualmente, sin efecto estimado; no queda en la caché.
      if (e instanceof SimulacionTardia) setPreview(SIMULACION_TARDIA)
      else setErrorPreview((e as Error).message)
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
        : await portfolioApi.createManualTx(data, claves.de(data))
      claves.olvidar()

      setGuardadaId(result.id ?? null)
      // El FIFO se recalcula en segundo plano: el aviso global lo muestra hasta que acaba.
      recalculoProgramado(queryClient)
      // Operación nueva guardada: sus wallets y su comisión se proponen la próxima vez (#551).
      if (!isEditMode) recordar(wizardResult.operationTypeId, wizardResult.fields)
      // Las simulaciones guardadas ya no valen: el historial cambió.
      queryClient.removeQueries({ queryKey: ['nueva-operacion-simulacion'] })
      setStep('done')
      onSuccess()
    } catch (e) {
      setError(errorGuardado(e, isEditMode))
      setStep('preview')
    }
  }

  return (
    <Modal onClose={intentarCerrar} labelledBy={titleId} size="xl"
      // Altura fija: el diálogo no salta de tamaño ni de posición al cambiar de paso (#551).
      className="relative sm:h-[min(88vh,52rem)] max-sm:h-[92dvh]">
      <div ref={contenido} className="contents">

        {step === 'wizard' && (
          <OperationWizard
            titleId={titleId}
            notice={importNotice}
            initialValues={wizardResult ? { operationTypeId: wizardResult.operationTypeId, fields: wizardResult.fields } : initialValues}
            original={transaction}
            onComplete={handleWizardComplete}
            onCancel={intentarCerrar}
            onCambios={onCambios}
          />
        )}

        {(step === 'preview' || step === 'saving') && wizardResult && (
          <>
            <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
              <div>
                <h2 id={titleId} className="font-semibold text-xl">{isEditMode ? 'Confirmar edición' : 'Confirmar operación'}</h2>
                {importNotice}
              </div>
              <button type="button" onClick={intentarCerrar} aria-label="Cerrar" className={CERRAR}>
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">

              {error && (
                <div role="alert" className="p-3 bg-negative/10 border border-negative/30 rounded-lg text-base text-negative-ink space-y-2">
                  <p className="flex items-start gap-2 font-medium"><AlertTriangle size={16} aria-hidden="true" className="shrink-0 mt-1" />{error.titulo}</p>
                  <p className="text-sm text-fg">{error.detalle}</p>
                  {error.reintentable && (
                    <Button variant="secondary" size="sm" onClick={handleConfirm} icon={<RotateCw size={14} aria-hidden="true" />}>Reintentar</Button>
                  )}
                </div>
              )}

              {previewLoading ? (
                <SkeletonGroup label="Calculando el efecto de la operación" className="space-y-3">
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-24 w-full" />
                </SkeletonGroup>
              ) : preview ? (
                <ManualTxPreviewPanel preview={preview} wizardResult={wizardResult} tipo={tipoElegido} />
              ) : errorPreview ? (
                <p className="p-3 bg-background-tertiary rounded-lg text-sm text-fg-muted">No se pudo calcular el efecto ahora ({errorPreview}). Puedes guardar igualmente: se calculará al guardar.</p>
              ) : null}
            </div>

            <div className="flex items-center justify-between px-6 py-4 border-t border-border shrink-0">
              <button
                type="button"
                onClick={() => setStep('wizard')}
                disabled={step === 'saving'}
                className={`flex items-center gap-1.5 px-3 ${TACTIL} text-sm whitespace-nowrap text-fg-muted hover:text-fg transition-colors rounded-lg focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-40`}
              >
                <ChevronLeft size={14} aria-hidden="true" />
                Atrás
              </button>
              <Button variant="accion" size="lg" onClick={handleConfirm} disabled={previewLoading} loading={step === 'saving'}
                icon={<CheckCircle size={14} aria-hidden="true" />}>
                {step === 'saving'
                  ? (isEditMode ? 'Actualizando…' : 'Guardando…')
                  : (isEditMode ? 'Confirmar y actualizar' : 'Confirmar y guardar')}
              </Button>
            </div>
          </>
        )}

        {step === 'done' && wizardResult && (
          <ManualTxDoneScreen
            isEditMode={isEditMode}
            preview={preview}
            wizardResult={wizardResult}
            tipo={tipoElegido}
            txId={guardadaId}
            onClose={onClose}
            onAddAnother={isEditMode ? undefined : () => {
              setStep('wizard')
              setPreview(null)
              setWizardResult(null)
              setGuardadaId(null)
              setCambios(false)
            }}
          />
        )}

      </div>
        {confirmando && <ConfirmarDescarte editando={isEditMode} onSeguir={() => setConfirmando(false)} onDescartar={onClose} />}
    </Modal>
  )
}

/** Confirmación de descarte dentro del diálogo (#551): el foco va a «Seguir editando». */
export function ConfirmarDescarte({ editando, onSeguir, onDescartar }: { editando: boolean; onSeguir: () => void; onDescartar: () => void }) {
  const tituloId = useId()
  const seguir = useRef<HTMLButtonElement>(null)
  useEffect(() => { seguir.current?.focus() }, [])
  return (
    <div className="absolute inset-0 z-[70] grid place-items-center bg-black/50 rounded-[inherit] p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby={tituloId}
        className="w-full max-w-sm rounded-xl border border-border bg-background-card p-5 shadow-2xl space-y-4">
        <div className="space-y-1">
          <h3 id={tituloId} className="text-base font-semibold text-fg">{editando ? '¿Descartar los cambios?' : '¿Descartar la operación?'}</h3>
          <p className="text-sm text-fg-muted">Lo que has escrito se perderá.</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={seguir} variant="secondary" onClick={onSeguir}>Seguir editando</Button>
          <Button variant="danger" onClick={onDescartar}>{editando ? 'Descartar los cambios' : 'Descartar la operación'}</Button>
        </div>
      </div>
    </div>
  )
}
