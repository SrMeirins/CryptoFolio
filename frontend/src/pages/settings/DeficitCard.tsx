import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PackageX } from 'lucide-react'
import { portfolioApi } from '../../api/portfolio'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { QueryError, Switch } from '../../components/ui'
import { useSettingFeedback } from '../../hooks/useSettingFeedback'
import { useToast } from '../../hooks/useToast'
import { DEFICIT_COSTE_CERO_KEY, deficitCosteCero, mensajeCambioDeficit } from '../../utils/deficitCosteCero'
import { failure } from '../../utils/queryFailure'
import { guardarYRecalcular, tituloFallo } from './guardarYRecalcular'
import { SavedMark } from './SavedMark'
import { SettingsCard } from './SettingsCard'

// Ventas con lotes insuficientes (#709): opción prudente, desactivada por
// defecto. Cambiarla recalcula el FIFO, con confirmación y Deshacer, como la
// comisión de red (#532).
export function DeficitCard({ index = 0 }: { index?: number }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const { saved, confirm } = useSettingFeedback()
  const configQ = useQuery({ queryKey: ['config'], queryFn: portfolioApi.getConfig })
  const declQ = useQuery({ queryKey: ['fiscal-declaraciones'], queryFn: portfolioApi.getDeclaraciones })
  const { data: declaraciones = [] } = declQ
  const activa = deficitCosteCero(configQ.data)
  const [pendiente, setPendiente] = useState<boolean | null>(null)
  const [aplicando, setAplicando] = useState(false)
  const ejercicios = [...new Set(declaraciones.map(d => d.ejercicio))].sort()

  /** Guarda la opción y recalcula el FIFO; `undoable`: ofrece volver a la anterior. */
  async function aplicar(next: boolean, undoable = true) {
    setPendiente(null)
    setAplicando(true)
    const r = await guardarYRecalcular(queryClient, DEFICIT_COSTE_CERO_KEY, String(next))
    setAplicando(false)
    if (!r.ok) {
      toast.fail(tituloFallo(r, 'No se pudo cambiar la opción'), r.error)
      return
    }
    confirm(DEFICIT_COSTE_CERO_KEY, next ? 'La parte sin lote computa con coste 0; FIFO recalculado' : 'La parte sin lote no computa; FIFO recalculado',
      undoable ? () => void aplicar(!next, false) : undefined)
  }

  // Fallo de sus consultas (#498): se dice en la tarjeta, con Reintentar.
  const fallo = failure(configQ, declQ)
  return (
    <SettingsCard index={index} icon={PackageX} title="Ventas con lotes insuficientes" status={<SavedMark stamp={saved} id={DEFICIT_COSTE_CERO_KEY} />}
      description={<>
        Qué se hace cuando una venta, permuta o pago supera las unidades registradas, casi siempre porque falta importar historial.
        Por defecto, la parte sin lote no computa y Fiscal lo avisa.
        <strong className="font-medium text-fg"> Con la opción activada</strong>, cuenta como ganancia entera, con coste 0.
      </>}>
      {fallo && <QueryError what="la opción actual" error={fallo.error} onRetry={fallo.retry} className="mb-3 rounded-xl border border-border" />}
      <div className="flex items-center gap-3">
        <Switch id="deficit-coste-cero" checked={activa} disabled={aplicando || !!fallo || configQ.isLoading} onChange={setPendiente} />
        <label htmlFor="deficit-coste-cero" className="text-sm text-fg cursor-pointer">Computar la parte sin lote con coste 0</label>
      </div>
      <p className="text-xs text-fg-subtle leading-relaxed">
        Es el criterio prudente si no puedes justificar la compra, aunque puedes pagar de más. No incluye los intereses de préstamos de margen que se pagan sin lotes en la wallet: siguen sin computar y sin aviso.
        Lo mejor es completar el historial; ante la duda, consulta con un asesor.
      </p>
      {aplicando && <p role="status" className="text-xs text-fg-subtle">Recalculando el FIFO…</p>}
      {pendiente !== null && (
        <ConfirmDialog title={pendiente ? 'Computar la parte sin lote con coste 0' : 'Dejar de computar la parte sin lote'} confirmLabel="Cambiar la opción y recalcular"
          message={mensajeCambioDeficit(pendiente, ejercicios)}
          onConfirm={() => void aplicar(pendiente)} onCancel={() => setPendiente(null)} />
      )}
    </SettingsCard>
  )
}
