import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { FieldDefinition, ManualTxPreview, OperationType } from '../../api/portfolio'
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

// Los campos se agrupan por pregunta (#551): qué, cuánto, cuándo y dónde. Lo que no es
// obligatorio (comisión, exchange, hash y notas) va plegado en «Más datos».
type Bloque = 'que' | 'cuanto' | 'cuando' | 'donde' | 'mas'
const BLOQUES: Record<Bloque, string> = { que: 'Qué', cuanto: 'Cuánto', cuando: 'Cuándo', donde: 'Dónde', mas: 'Más datos' }
const POR_NOMBRE: Record<string, Bloque> = {
  asset: 'que', cost_asset: 'que', fee_asset: 'que', income_type: 'que',
  amount: 'cuanto', cost_amount: 'cuanto', price_eur: 'cuanto', fee_amount: 'cuanto',
  timestamp: 'cuando', from_wallet: 'donde', to_wallet: 'donde',
}
function bloqueDe(f: FieldDefinition): Bloque {
  const b = POR_NOMBRE[f.name]
  if (!b) return 'mas'
  // La comisión es opcional salvo en los tipos de comisión: plegada en «Más datos».
  if ((f.name === 'fee_asset' || f.name === 'fee_amount') && !f.required) return 'mas'
  return b
}

/** Paso 2 de «Nueva operación» (#551): formulario por bloques a la izquierda y resumen en vivo a la derecha. */
export function FieldsStep({ tipo, valores, onChange, preview, calculando, saldo, estadoPrecio, salidaConSaldo, conocidos, saldos, devuelto, errores, aplicarATodas }: FieldsStepProps) {
  const salida = campoDeSalida(tipo)
  const activoSalida = salida && typeof valores[salida.asset] === 'string' ? (valores[salida.asset] as string).toUpperCase() : ''
  const fechaFutura = valores.timestamp ? new Date(valores.timestamp as string) > new Date() : false
  const resumen = construirResumen({ tipo, campos: valores, preview, calculando, saldo })
  resumen.avisos.unshift(...errores)
  const walletOrigen = typeof valores.from_wallet === 'string' ? valores.from_wallet : ''
  const conocidasOpc = opcionesConocidas(conocidos, saldos)

  const hashMal = !hashValido(String(valores.tx_hash ?? ''))
  // «Más datos» se abre solo si ya trae algo (al editar) o si el hash tiene un error que corregir.
  const mas = tipo.fields.filter(f => bloqueDe(f) === 'mas')
  const traeAlgo = mas.some(f => valores[f.name] !== undefined && valores[f.name] !== '' && valores[f.name] !== null)
  const [masAbierto, setMasAbierto] = useState(false)
  const abierto = masAbierto || traeAlgo || hashMal

  // En las salidas, «Dónde» va primero: el selector de activo solo ofrece lo que tiene saldo en esa wallet.
  const orden: Bloque[] = salida ? ['donde', 'que', 'cuanto', 'cuando'] : ['que', 'cuanto', 'cuando', 'donde']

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
    if (!valores.from_wallet) return <p className="text-sm text-fg-muted">Elige la wallet para ver tu saldo de {activoSalida}.</p>
    if (saldo === null) return null
    return (
      <div className="flex items-center gap-2 text-sm text-fg-muted h-6">
        <span>Saldo: <span className="mono text-fg">{formatAmount(saldo)} {activoSalida}</span></span>
        <button type="button" disabled={saldo <= 0} onClick={() => onChange(salida.amount, saldo)}
          aria-label={`Usar todo el saldo: ${formatAmount(saldo)} ${activoSalida}`}
          className="px-2 leading-5 rounded-md border border-border text-brand-ink hover:bg-background-tertiary disabled:opacity-40 disabled:cursor-not-allowed focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
          Máx.
        </button>
      </div>
    )
  }

  function campo(field: FieldDefinition) {
    const esPrecio = field.name === 'price_eur'
    const extra = esPrecio ? <p aria-live="polite" className="text-sm text-fg-muted">{textoPrecio(estadoPrecio)}</p>
      : field.name === 'timestamp' ? (fechaFutura ? <p className="text-sm text-warning-ink">La fecha es futura: comprueba que sea correcta.</p> : null)
      : field.name === 'tx_hash' ? (hashMal ? <p role="alert" className="text-sm text-negative-ink">Solo letras, cifras y . _ : + / = -, hasta 128 caracteres.</p> : null)
      : saldoDe(field.name)
    const reserva = esPrecio || field.name === 'timestamp' || field.name === 'tx_hash' || (!!salida && field.name === salida.amount)
    return (
      <DynamicField field={esPrecio ? { ...field, label: 'Precio por unidad en EUR', hint: 'Si lo dejas vacío, se usa el precio de mercado del día.' } : field}
        value={valores[field.name]} onChange={v => onChange(field.name, v)} extra={reserva ? (extra ?? null) : undefined}
        activos={field.type === 'asset' ? activosDe(field.name) : undefined} />
    )
  }

  return (
    <div className="p-5 grid gap-6 md:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="min-w-0 space-y-6">
        {orden.map(b => {
          const campos = tipo.fields.filter(f => bloqueDe(f) === b)
          if (campos.length === 0) return null
          return (
            <section key={b} aria-labelledby={`bloque-${b}`} className="space-y-3">
              <h3 id={`bloque-${b}`} className="text-base font-semibold text-fg">{BLOQUES[b]}</h3>
              <div className={`grid gap-4 ${b === 'cuanto' && campos.length > 1 ? 'sm:grid-cols-2' : ''}`}>{campos.map(f => <div key={f.name} className={f.name === 'price_eur' ? 'sm:col-span-2' : ''}>{campo(f)}</div>)}</div>
            </section>
          )
        })}

        {mas.length > 0 && (
          <section aria-labelledby="bloque-mas">
            <h3 id="bloque-mas" className="text-base font-semibold text-fg">
              <button type="button" aria-expanded={abierto} aria-controls="bloque-mas-campos" onClick={() => setMasAbierto(a => !a)}
                className="flex items-center gap-2 rounded-lg -mx-1 px-1 py-1 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
                <ChevronDown size={18} aria-hidden="true" className={`transition-transform ${abierto ? '' : '-rotate-90'}`} />
                Más datos <span className="text-sm font-normal text-fg-muted">(opcional)</span>
              </button>
            </h3>
            <div id="bloque-mas-campos" hidden={!abierto} className="grid gap-4 pt-3">{mas.map(campo)}</div>
          </section>
        )}

        {aplicarATodas && (
          <div className="flex items-center gap-2">
            <input type="checkbox" id="applyToAll" checked={aplicarATodas.valor} onChange={e => aplicarATodas.onChange(e.target.checked)}
              className="w-5 h-5 rounded-lg accent-accent-blue" />
            <label htmlFor="applyToAll" className="text-sm text-fg-muted">
              Aplicar a todas las operaciones del tipo <span className="text-warning-ink mono">{aplicarATodas.etiqueta}</span>
            </label>
          </div>
        )}
      </div>

      <ResumenVivo resumen={resumen} calculando={calculando}
        ayuda={{ titulo: tipo.label, texto: tipo.helper, ejemplo: tipo.example, fiscal: tipo.fiscalHelper }} />
    </div>
  )
}
