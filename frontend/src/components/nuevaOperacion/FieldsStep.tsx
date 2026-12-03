import { useState } from 'react'
import { AlertCircle, Info } from 'lucide-react'
import type { ManualTxPreview, OperationType } from '../../api/portfolio'
import { DynamicField } from '../DynamicField'
import { formatAmount } from '../../utils/format'
import { ResumenVivo } from './ResumenVivo'
import { construirResumen } from './resumenVivo'
import { campoDeSalida } from './tiposOperacion'
import { opcionesConSaldo, opcionesConocidas, hashValido, type SaldoWallet } from './activos'
import { textoPrecio, type EstadoPrecio } from './precio'
import type { AssetMetadata } from '../../api/portfolio'

interface FieldsStepProps {
  tipo: OperationType
  valores: Record<string, unknown>
  onChange: (name: string, value: unknown) => void
  preview: ManualTxPreview | null
  calculando: boolean
  saldo: number | null
  /** Estado del precio por unidad (hueco fijo bajo el campo). */
  estadoPrecio: EstadoPrecio
  /** En las salidas, el selector ofrece solo activos con saldo (no al catalogar una operación de un CSV). */
  salidaConSaldo: boolean
  /** Activos que conoce la app y saldos por wallet, cargados una vez al abrir el diálogo. */
  conocidos: readonly AssetMetadata[]
  saldos: readonly SaldoWallet[]
  /** Al editar, lo que la operación original ya consume (vuelve al saldo). */
  devuelto: { asset: string; walletId: string; cantidad: number } | null
  /** Errores de los campos, que se muestran en el resumen y bloquean el paso siguiente. */
  errores: string[]
  /** Casilla «aplicar a todas» al catalogar una operación desconocida de un CSV. */
  aplicarATodas?: { etiqueta: string; valor: boolean; onChange: (v: boolean) => void }
}

/** Paso 2 de «Nueva operación» (#551): formulario a la izquierda y resumen en vivo a la derecha. */
export function FieldsStep({ tipo, valores, onChange, preview, calculando, saldo, estadoPrecio, salidaConSaldo, conocidos, saldos, devuelto, errores, aplicarATodas }: FieldsStepProps) {
  const [ayuda, setAyuda] = useState(false)
  const salida = campoDeSalida(tipo)
  const activoSalida = salida && typeof valores[salida.asset] === 'string' ? (valores[salida.asset] as string).toUpperCase() : ''
  const fechaFutura = valores.timestamp ? new Date(valores.timestamp as string) > new Date() : false
  const resumen = construirResumen({ tipo, campos: valores, preview, calculando, saldo })
  resumen.avisos.unshift(...errores)
  const walletOrigen = typeof valores.from_wallet === 'string' ? valores.from_wallet : ''
  const conocidasOpc = opcionesConocidas(conocidos, saldos)
  // En las salidas, la wallet va primero: el selector de activo solo ofrece lo que tiene saldo en ella.
  const campos = salida ? [...tipo.fields].sort((a, b) => rangoCampo(a.name) - rangoCampo(b.name)) : tipo.fields
  function rangoCampo(n: string): number { return n === 'timestamp' ? 0 : n === 'from_wallet' ? 1 : 2 }

  function activosDe(nombre: string) {
    if (salidaConSaldo && salida && nombre === salida.asset && tipo.fields.some(f => f.name === 'from_wallet')) {
      return { opciones: opcionesConSaldo(conocidos, saldos, walletOrigen, devuelto), libre: false,
        vacio: walletOrigen ? 'Esta wallet no tiene activos con saldo.' : 'Elige antes la wallet para ver sus activos con saldo.' }
    }
    return { opciones: conocidasOpc, libre: true }
  }

  function saldoDe(nombre: string) {
    if (!salida || nombre !== salida.amount) return null
    if (!activoSalida) return null
    if (!valores.from_wallet) return <p className="text-xs text-fg-muted">Elige la wallet para ver tu saldo de {activoSalida}.</p>
    if (saldo === null) return null
    return (
      <div className="flex items-center gap-2 text-xs text-fg-muted h-5">
        <span>Saldo en la wallet: <span className="mono text-fg">{formatAmount(saldo)} {activoSalida}</span></span>
        <button type="button" disabled={saldo <= 0} onClick={() => onChange(salida.amount, saldo)}
          aria-label={`Usar todo el saldo: ${formatAmount(saldo)} ${activoSalida}`}
          className="px-2 leading-4 rounded-md border border-border text-brand hover:bg-background-tertiary disabled:opacity-40 disabled:cursor-not-allowed">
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

        <p className="mb-3 text-xs text-fg-subtle"><span aria-hidden="true">*</span> Los campos marcados como obligatorios hay que rellenarlos.</p>
        <div className="space-y-3.5">
          {campos.map(field => {
            const esPrecio = field.name === 'price_eur'
            const hashMal = field.name === 'tx_hash' && !hashValido(String(valores.tx_hash ?? ''))
            const extra = esPrecio ? <p aria-live="polite" className="text-xs text-fg-muted">{textoPrecio(estadoPrecio)}</p>
              : field.name === 'timestamp' ? (fechaFutura ? <p className="text-xs text-warning-ink flex items-center gap-1"><AlertCircle size={11} aria-hidden="true" />La fecha es futura: comprueba que sea correcta.</p> : null)
              : field.name === 'tx_hash' ? (hashMal ? <p role="alert" className="text-xs text-negative-ink">Solo letras, cifras y . _ : + / = -, hasta 128 caracteres.</p> : null)
              : saldoDe(field.name)
            const reserva = esPrecio || field.name === 'timestamp' || field.name === 'tx_hash' || (!!salida && field.name === salida.amount)
            return (
              <DynamicField key={field.name} field={esPrecio ? { ...field, label: 'Precio por unidad en EUR', hint: undefined } : field}
                value={valores[field.name]} onChange={v => onChange(field.name, v)} extra={reserva ? (extra ?? null) : undefined}
                activos={field.type === 'asset' ? activosDe(field.name) : undefined} />
            )
          })}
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
