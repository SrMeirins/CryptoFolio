import { useState, useEffect, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, ChevronLeft, CheckCircle, X } from 'lucide-react'
import { portfolioApi, type OperationType, type CatalogData, type Transaction } from '../api/portfolio'
import { buildInitialFields } from '../utils/operationWizardFields'
import { buttonClasses, iconButtonClasses, Skeleton, SkeletonGroup, QueryError } from './ui'
import { TypeStep } from './nuevaOperacion/TypeStep'
import { FieldsStep } from './nuevaOperacion/FieldsStep'
import { useSimulacion } from './nuevaOperacion/useSimulacion'
import { guardarReciente } from './nuevaOperacion/tiposOperacion'

interface OperationWizardProps {
  unknownOperation?: {
    originalLabel: string; timestamp: string; asset: string; amount: number
    rawData?: Record<string, unknown>
  }
  initialValues?: { operationTypeId: string; fields: Record<string, unknown> }
  onComplete: (result: WizardResult) => void
  onCancel: () => void
  /** id del título, para nombrar el diálogo que lo contiene. */
  titleId?: string
  /** Aviso bajo el título (p. ej. al editar una importada, #378). */
  notice?: ReactNode
  /** Operación que se edita: la simulación del efecto fiscal la retira antes de calcular (#551). */
  original?: Transaction
}

export interface WizardResult {
  operationTypeId: string
  fields: Record<string, unknown>
  applyToAll?: boolean
}

// ── Componente principal ───────────────────────────────────────────────────
// Espera al catálogo y monta el formulario solo cuando está disponible.
export function OperationWizard(props: OperationWizardProps) {
  const catalogQ = useQuery({ queryKey: ['operation-catalog'], queryFn: portfolioApi.getCatalog })
  const { data: catalog } = catalogQ

  if (!catalog) {
    if (catalogQ.isError) return <QueryError what="el catálogo de operaciones" error={catalogQ.error} onRetry={() => void catalogQ.refetch()} />
    return (
      <SkeletonGroup label="Cargando el catálogo de operaciones" className="h-64 space-y-3 p-1">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-24 w-full" />
      </SkeletonGroup>
    )
  }
  return <OperationWizardForm {...props} catalog={catalog} />
}

function OperationWizardForm({ catalog, unknownOperation, initialValues, onComplete, onCancel, titleId, notice, original }: OperationWizardProps & { catalog: CatalogData }) {
  // Modo edición: tipo y campos precargados desde initialValues. Si el tipo
  // no tiene formulario, se empieza en «Tipo» sin perder los campos (#394).
  const initialType = initialValues
    ? catalog.operations.find(op => op.id === initialValues.operationTypeId) ?? null
    : null
  const [step, setStep]                 = useState<'type' | 'fields'>(initialType ? 'fields' : 'type')
  const [selectedType, setSelectedType] = useState<OperationType | null>(initialType)
  const [fieldValues, setFieldValues]   = useState<Record<string, unknown>>(
    () => buildInitialFields(initialValues?.fields ?? {}, unknownOperation),
  )
  const [applyToAll, setApplyToAll]     = useState(false)
  const [autoPrice, setAutoPrice]       = useState<number | null>(null)
  const [autoPriceLoading, setAutoPriceLoading] = useState(false)

  // Al cambiar de paso, si el usuario vació la fecha, vuelve a "ahora"
  // (salvo que la operación venga de un CSV, que ya trae su propia fecha).
  function goToStep(next: 'type' | 'fields') {
    setStep(next)
    if (!fieldValues.timestamp && !unknownOperation) {
      setFieldValues(prev => ({ ...prev, timestamp: new Date().toISOString() }))
    }
  }

  // Auto-precio en tiempo real. Deps sin fieldValues.price_eur a propósito:
  // el guard `if (fieldValues.price_eur) return` ya cubre no pisar un precio
  // que el usuario haya escrito a mano, sin necesidad de re-disparar el
  // efecto cada vez que ese campo cambia.
  useEffect(() => {
    if (!selectedType) return
    const asset     = fieldValues.asset as string
    const timestamp = fieldValues.timestamp as string
    if (!asset || !timestamp) return

    const hasPriceAuto = selectedType.fields.some(f => f.name === 'price_eur' && f.auto)
    if (!hasPriceAuto) return
    if (fieldValues.price_eur) return

    const debounce = setTimeout(async () => {
      setAutoPriceLoading(true)
      try {
        const dateStr = new Date(timestamp).toISOString().slice(0, 10)
        const { price_eur } = await portfolioApi.getHistoricalPrice(asset, dateStr)
        setAutoPrice(price_eur > 0 ? price_eur : null)
      } catch { setAutoPrice(null) }
      finally { setAutoPriceLoading(false) }
    }, 800)
    return () => clearTimeout(debounce)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldValues.asset, fieldValues.timestamp, selectedType])

  function handleFieldChange(name: string, value: unknown) {
    setFieldValues(prev => ({ ...prev, [name]: value }))
    if (name === 'price_eur') setAutoPrice(null)
  }

  function handleSelectType(op: OperationType) {
    setSelectedType(op)
    setAutoPrice(null)
    guardarReciente(op.id)
    goToStep('fields')
  }

  function isFormValid() {
    if (!selectedType) return false
    return selectedType.fields.filter(f => f.required).every(f => {
      const val = fieldValues[f.name]
      return val !== undefined && val !== null && val !== ''
    })
  }
  const valid = isFormValid()

  function handleComplete() {
    if (!selectedType || !valid) return
    const finalFields = { ...fieldValues }
    if (autoPrice && !finalFields.price_eur) finalFields.price_eur = autoPrice
    onComplete({ operationTypeId: selectedType.id, fields: finalFields, applyToAll })
  }

  // Al catalogar una operación de un CSV no hay nada que simular: el efecto
  // se ve al importar. En el resto, el motor FIFO calcula el efecto en vivo.
  const { preview, calculando, saldo } = useSimulacion({
    tipo: selectedType, campos: fieldValues, completo: valid && step === 'fields', activa: !unknownOperation, original,
  })

  // Atajos del diálogo (#551): Ctrl+Intro guarda y Alt+Flecha izquierda vuelve al paso anterior.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (step !== 'fields') return
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); handleComplete() }
      if (e.key === 'ArrowLeft' && e.altKey && !initialType) { e.preventDefault(); goToStep('type') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const pasos = [{ key: 'type', label: 'Tipo' }, { key: 'fields', label: 'Detalles' }] as const
  const titulo = unknownOperation ? 'Catalogar operación' : initialValues ? 'Editar operación' : 'Nueva operación'

  return (
    <div className="flex flex-col h-full max-h-[85vh]">

      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
        <div>
          <h2 id={titleId} className="font-semibold text-lg">{titulo}</h2>
          {notice}
          {unknownOperation && (
            <p className="text-xs text-fg-subtle mt-0.5">
              Original: <span className="text-warning mono">{unknownOperation.originalLabel}</span>
              {' · '}{unknownOperation.asset} {unknownOperation.amount}
              {' · '}{new Date(unknownOperation.timestamp).toLocaleDateString('es-ES')}
            </p>
          )}
        </div>
        <button type="button" onClick={onCancel} aria-label="Cerrar" className={iconButtonClasses('sm')}>
          <X size={18} />
        </button>
      </div>

      {/* Progreso */}
      <ol aria-label="Pasos" className="flex items-center gap-2 px-6 py-3 border-b border-border shrink-0 bg-background-primary/50">
        {pasos.map((s, i) => {
          const cur = step === 'type' ? 0 : 1
          return (
            <li key={s.key} aria-current={i === cur ? 'step' : undefined} className="flex items-center gap-2">
              {i > 0 && <ChevronRight size={11} aria-hidden="true" className="text-fg-subtle" />}
              <div className={`flex items-center gap-1.5 text-xs font-medium ${i === cur ? 'text-brand' : i < cur ? 'text-positive' : 'text-fg-subtle'}`}>
                <div className={`w-5 h-5 rounded-full flex items-center justify-center text-xs ${
                  i === cur ? 'bg-brand-solid text-on-brand' : i < cur ? 'bg-positive text-on-positive' : 'bg-background-tertiary text-fg-subtle'
                }`}>
                  {i < cur ? <CheckCircle size={11} aria-hidden="true" /> : i + 1}
                </div>
                {s.label}
              </div>
            </li>
          )
        })}
        {selectedType && step !== 'type' && (
          <span className="ml-auto text-xs px-2 py-0.5 rounded-full font-medium bg-overlay/8 text-fg-muted">{selectedType.label}</span>
        )}
      </ol>

      {/* Contenido */}
      <div className="flex-1 overflow-y-auto">
        {step === 'type' && <TypeStep catalog={catalog} onSelect={handleSelectType} />}
        {step === 'fields' && selectedType && (
          <FieldsStep tipo={selectedType} valores={fieldValues} onChange={handleFieldChange}
            preview={preview} calculando={calculando} saldo={saldo}
            autoPrice={autoPrice} autoPriceLoading={autoPriceLoading}
            aplicarATodas={unknownOperation ? { etiqueta: unknownOperation.originalLabel, valor: applyToAll, onChange: setApplyToAll } : undefined} />
        )}
      </div>

      {/* Pie */}
      <div className="flex items-center justify-between px-5 py-3.5 border-t border-border shrink-0">
        <button type="button" onClick={() => (step === 'type' ? onCancel() : goToStep('type'))}
          className="flex items-center gap-1.5 px-3 py-2 text-sm text-fg-muted hover:text-fg transition-colors">
          <ChevronLeft size={14} aria-hidden="true" />
          {step === 'type' ? 'Cancelar' : 'Atrás'}
        </button>

        {step === 'fields' && (
          <button type="button" onClick={handleComplete} disabled={!valid} aria-keyshortcuts="Control+Enter"
            className={buttonClasses('primary', 'lg', 'flex')}>
            {unknownOperation ? 'Catalogar' : 'Revisar y guardar'}
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  )
}
