import { useState } from 'react'
import { AlertCircle, Info, Zap } from 'lucide-react'
import type { ManualTxPreview, OperationType } from '../../api/portfolio'
import { DynamicField } from '../DynamicField'
import { formatAmount, formatNumber } from '../../utils/format'
import { ResumenVivo } from './ResumenVivo'
import { construirResumen } from './resumenVivo'
import { campoDeSalida } from './tiposOperacion'

interface FieldsStepProps {
  tipo: OperationType
  valores: Record<string, unknown>
  onChange: (name: string, value: unknown) => void
  preview: ManualTxPreview | null
  calculando: boolean
  saldo: number | null
  autoPrice: number | null
  autoPriceLoading: boolean
  /** Casilla «aplicar a todas» al catalogar una operación desconocida de un CSV. */
  aplicarATodas?: { etiqueta: string; valor: boolean; onChange: (v: boolean) => void }
}

/** Paso 2 de «Nueva operación» (#551): formulario a la izquierda y resumen en vivo a la derecha. */
export function FieldsStep({ tipo, valores, onChange, preview, calculando, saldo, autoPrice, autoPriceLoading, aplicarATodas }: FieldsStepProps) {
  const [ayuda, setAyuda] = useState(false)
  const salida = campoDeSalida(tipo)
  const activoSalida = salida && typeof valores[salida.asset] === 'string' ? (valores[salida.asset] as string).toUpperCase() : ''
  const fechaFutura = valores.timestamp ? new Date(valores.timestamp as string) > new Date() : false
  const resumen = construirResumen({ tipo, campos: valores, preview, calculando, saldo })

  function saldoDe(nombre: string) {
    if (!salida || nombre !== salida.amount) return undefined
    if (!activoSalida) return undefined
    if (!valores.from_wallet) return <p className="text-xs text-fg-subtle">Elige la wallet para ver tu saldo de {activoSalida}.</p>
    if (saldo === null) return undefined
    return (
      <div className="flex items-center gap-2 text-xs text-fg-subtle">
        <span>Saldo en la wallet: <span className="mono text-fg">{formatAmount(saldo)} {activoSalida}</span></span>
        <button type="button" disabled={saldo <= 0} onClick={() => onChange(salida.amount, saldo)}
          aria-label={`Usar todo el saldo: ${formatAmount(saldo)} ${activoSalida}`}
          className="px-2 py-0.5 rounded-md border border-border text-brand hover:bg-background-tertiary disabled:opacity-40 disabled:cursor-not-allowed">
          Máx.
        </button>
      </div>
    )
  }

  return (
    <div className="p-5 grid gap-5 md:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="min-w-0">
        <button type="button" onClick={() => setAyuda(a => !a)} aria-expanded={ayuda}
          className="flex items-center gap-2 text-xs text-brand hover:text-brand/80 transition-colors mb-4">
          <Info size={12} aria-hidden="true" />
          {ayuda ? 'Ocultar ayuda fiscal' : 'Ver ayuda y tratamiento fiscal'}
        </button>

        {ayuda && (
          <div className="mb-5 space-y-2">
            <div className="bg-background-tertiary rounded-xl p-4 text-xs space-y-2">
              <div className="font-medium text-fg">{tipo.label}</div>
              <p className="text-fg-muted leading-relaxed">{tipo.helper}</p>
              {tipo.example && <div className="text-fg-subtle italic border-l-2 border-border pl-3">{tipo.example}</div>}
            </div>
            <div className="bg-warning/5 border border-warning/20 rounded-xl p-4 text-xs">
              <div className="flex items-center gap-1.5 text-warning font-medium mb-2">
                <AlertCircle size={12} aria-hidden="true" /> Tratamiento fiscal: España, IRPF
              </div>
              <p className="text-fg-muted leading-relaxed">{tipo.fiscalHelper}</p>
            </div>
          </div>
        )}

        {(autoPrice || autoPriceLoading) && (
          <div className="mb-4 flex items-center gap-2 p-2.5 bg-brand/5 border border-brand/20 rounded-lg text-xs">
            <Zap size={11} aria-hidden="true" className="text-brand shrink-0" />
            {autoPriceLoading
              ? <span className="text-fg-muted">Consultando el precio histórico...</span>
              : <span className="text-fg-muted">
                  Precio detectado: <span className="text-fg font-medium mono">{formatNumber(autoPrice ?? 0, 6, 6)} EUR</span>
                  <span className="text-fg-subtle ml-1">(se usará automáticamente)</span>
                </span>}
          </div>
        )}

        {fechaFutura && (
          <div className="mb-4 flex items-center gap-2 p-2.5 bg-warning/5 border border-warning/20 rounded-lg text-xs text-warning">
            <AlertCircle size={11} aria-hidden="true" className="shrink-0" />
            La fecha introducida es futura. Comprueba que sea correcta.
          </div>
        )}

        <p className="mb-3 text-xs text-fg-subtle"><span aria-hidden="true">*</span> Los campos marcados como obligatorios hay que rellenarlos.</p>
        <div className="space-y-3.5">
          {tipo.fields.map(field => (
            <DynamicField key={field.name} field={field} value={valores[field.name]} onChange={v => onChange(field.name, v)} extra={saldoDe(field.name)} />
          ))}
        </div>

        {aplicarATodas && (
          <div className="mt-5 flex items-center gap-2">
            <input type="checkbox" id="applyToAll" checked={aplicarATodas.valor} onChange={e => aplicarATodas.onChange(e.target.checked)}
              className="w-4 h-4 rounded-lg accent-accent-blue" />
            <label htmlFor="applyToAll" className="text-xs text-fg-muted">
              Aplicar a todas las operaciones del tipo <span className="text-warning mono">{aplicarATodas.etiqueta}</span>
            </label>
          </div>
        )}
      </div>

      <ResumenVivo resumen={resumen} calculando={calculando} />
    </div>
  )
}
