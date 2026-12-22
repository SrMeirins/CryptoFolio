import { useState } from 'react'
import { textoFilas } from '../../pages/import/textoFilas'
import { ChevronDown } from 'lucide-react'
import type { FieldDefinition, ManualTxPreview, OperationType } from '../../api/portfolio'
import { DynamicField } from '../DynamicField'
import { formatAmount, formatEur } from '../../utils/format'
import { useWalletsResult } from '../../hooks/useWallets'
import { ResumenVivo } from './ResumenVivo'
import { avisoSaldo, comisionEnSalida, construirResumen, MUEVE_LOTES } from './resumenVivoLogic'
import { ENLACE, TACTIL } from './estilos'
import { campoDeSalida, FIAT_CON_IMPORTE } from './tiposOperacion'
import { opcionesConSaldo, opcionesConocidas, hashValido, type SaldoWallet } from './activos'
import { bloqueDe, filasDe } from './bloques'
import { textoPrecio, type EstadoPrecio } from './precio'
import { opcionesWallet } from './opcionesWallet'
import { comisionSugerida } from './recordar'
import type { AssetMetadata } from '../../api/portfolio'
import { redondearEur } from '../../utils/redondeo'

interface FieldsStepProps {
  tipo: OperationType
  valores: Record<string, unknown>
  onChange: (name: string, value: unknown) => void
  preview: ManualTxPreview | null
  calculando: boolean
  saldo: number | null
  /** Estado del precio por unidad del día (hueco fijo bajo el campo). */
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
  aplicarATodas?: { etiqueta: string; filas?: number; valor: boolean; onChange: (v: boolean) => void }
  /** Pone la fecha y hora actuales. */
  onAhora: () => void
}


/** Paso 2 de «Nueva operación» (#551): formulario en filas de dos a la izquierda y resumen en vivo a la derecha. */
export function FieldsStep({ tipo, valores, onChange, preview, calculando, saldo, estadoPrecio, salidaConSaldo, conocidos, saldos, devuelto, errores, aplicarATodas, onAhora }: FieldsStepProps) {
  const { wallets, fallo: falloWallets } = useWalletsResult()
  const salida = campoDeSalida(tipo)
  const txt = (v: unknown) => (typeof v === 'string' ? v.toUpperCase() : '')
  const activo = txt(valores.asset)
  const activoSalida = salida ? txt(valores[salida.asset]) : ''
  const fechaFutura = valores.timestamp ? new Date(valores.timestamp as string) > new Date() : false
  const nombreWallet = (id: string) => wallets.find(w => w.id === id)?.name ?? null
  const resumen = construirResumen({ tipo, campos: valores, preview, calculando, saldo, nombreWallet })
  resumen.avisos.unshift(...errores)
  const walletOrigen = typeof valores.from_wallet === 'string' ? valores.from_wallet : ''
  const conocidasOpc = opcionesConocidas(conocidos, saldos)
  const comision = comisionEnSalida(tipo, valores)

  const hashMal = !hashValido(String(valores.tx_hash ?? ''))
  // «Más datos» se abre solo si ya trae algo (al editar) o si el hash tiene un error que corregir.
  const mas = tipo.fields.filter(f => bloqueDe(f, tipo.id) === 'mas')
  const traeAlgo = mas.some(f => valores[f.name] !== undefined && valores[f.name] !== '' && valores[f.name] !== null)
  const [masAbierto, setMasAbierto] = useState<boolean | null>(null)
  const abierto = hashMal || (masAbierto ?? traeAlgo)
  const filas = filasDe(tipo.fields, tipo.id)
  // Saldo insuficiente (#551): aviso junto a la cantidad, asociado al campo; no bloquea el guardado.
  const textoAviso = avisoSaldo({ tipo, campos: valores, preview, saldo })
  const idAviso = 'nueva-operacion-aviso-saldo'
  const idPrecio = 'nueva-operacion-precio-dia'

  // Saldo de un activo en una wallet (de la carga inicial), con lo que devuelve la operación que se edita.
  function saldoEn(walletId: string, simbolo: string): number {
    const base = saldos.filter(s => s.wallet_id === walletId && s.asset.toUpperCase() === simbolo).reduce((t, s) => t + s.saldo, 0)
    return base + (devuelto && devuelto.walletId === walletId && devuelto.asset.toUpperCase() === simbolo ? devuelto.cantidad : 0)
  }

  function activosDe(nombre: string) {
    if (salidaConSaldo && salida && nombre === salida.asset && tipo.fields.some(f => f.name === 'from_wallet')) {
      return { opciones: opcionesConSaldo(conocidos, saldos, walletOrigen, devuelto), libre: false,
        vacio: walletOrigen ? 'Esta wallet no tiene activos con saldo.' : 'No tienes activos con saldo.' }
    }
    return {
      opciones: conocidasOpc, libre: true,
      // Activo nuevo (#677): se puede buscar en el catálogo de CoinGecko; al catalogar un CSV, no.
      catalogo: salidaConSaldo && nombre === 'asset',
      onCatalogo: nombre === 'asset' ? (c: { id: string; symbol: string; name: string } | undefined) => onChange('activo_catalogo', c ? { id: c.id, symbol: c.symbol, name: c.name } : undefined) : undefined,
    }
  }

  function walletsDe(nombre: string) {
    if (falloWallets) return undefined
    const destino = nombre === 'to_wallet'
    const simbolo = destino ? activo : (activoSalida || activo)
    return {
      activo: simbolo || undefined,
      opciones: opcionesWallet(wallets, {
        excluir: destino ? walletOrigen : undefined,
        externa: destino && tipo.id === 'WITHDRAW',
        saldo: simbolo && simbolo !== 'EUR' ? (id: string) => saldoEn(id, simbolo) : undefined,
      }),
    }
  }

  function sufijoDe(nombre: string): string | undefined {
    if (nombre === 'amount') return ['DEPOSIT_FIAT', 'WITHDRAW_FIAT'].includes(tipo.id) ? 'EUR' : (activo || undefined)
    if (nombre === 'cost_amount') return FIAT_CON_IMPORTE.has(tipo.id) ? 'EUR' : (txt(valores.cost_asset) || undefined)
    if (nombre === 'fee_amount') return MUEVE_LOTES.has(tipo.id) ? (activo || undefined) : (txt(valores.fee_asset) || undefined)
    if (nombre === 'price_eur') return 'EUR'
    return undefined
  }

  function saldoBajo(nombre: string) {
    if (!salida || nombre !== salida.amount || !activoSalida) return null
    const cant = typeof valores[salida.amount] === 'number' ? valores[salida.amount] as number : null
    // En traspasos y retiradas se escribe lo que llega: se dice cuánto sale de la de origen con la comisión.
    const sale = MUEVE_LOTES.has(tipo.id) && cant && comision ? <p className="text-sm text-fg-muted">Sale de la de origen: <span className="mono text-fg">{formatAmount(cant + comision)} {activoSalida}</span>, con la comisión.</p> : null
    const aviso = textoAviso ? <p id={idAviso} className="text-sm text-warning-ink">{textoAviso}</p> : null
    if (!valores.from_wallet) return <>{sale}<p className="text-sm text-fg-muted">Elige la wallet para ver tu saldo de {activoSalida}.</p></>
    if (saldo === null) return <>{sale}{aviso}</>
    // Con la comisión en el mismo activo, el máximo que puede llegar es el saldo menos la comisión.
    const max = Math.max(saldo - comision, 0)
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-sm text-fg-muted">
          <span>Saldo actual: <span className="mono text-fg">{formatAmount(saldo)} {activoSalida}</span></span>
          <button type="button" disabled={max <= 0} onClick={() => onChange(salida.amount, max)}
            aria-label={`Usar todo el saldo: ${formatAmount(max)} ${activoSalida}${comision ? ', descontada la comisión' : ''}`}
            className={`px-3 ${TACTIL} rounded-md border border-border text-brand-ink hover:bg-background-tertiary disabled:opacity-40 disabled:cursor-not-allowed focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand`}>
            Máx.
          </button>
        </div>
        {sale}
        {aviso}
      </div>
    )
  }

  // Importe en EUR de una compra o venta con EUR (#551): bajo el campo, el precio del día por unidad;
  // junto a la etiqueta, el total sugerido. El hueco de las dos líneas está reservado: nada salta.
  const cantidadEscrita = typeof valores.amount === 'number' ? valores.amount : null
  const totalSugerido = estadoPrecio.tipo === 'obtenido' && cantidadEscrita ? redondearEur(cantidadEscrita * estadoPrecio.precio) : null
  function importeSugerido() {
    return (
      <p id={idPrecio} aria-live="polite" className="text-sm text-fg-muted min-h-10">
        {estadoPrecio.tipo === 'pendiente' ? 'Elige el activo para ver el precio del día.'
          : estadoPrecio.tipo === 'sin_precio' ? 'Sin precio del día: escribe el importe, es obligatorio.' : textoPrecio(estadoPrecio, activo)}
      </p>
    )
  }

  function campo(field: FieldDefinition) {
    const n = field.name
    const esPrecio = n === 'price_eur'
    const sugerida = n === 'fee_amount' && MUEVE_LOTES.has(tipo.id) && activo && (valores.fee_amount === undefined || valores.fee_amount === '') ? comisionSugerida(activo) : null
    const importeFiat = n === 'cost_amount' && FIAT_CON_IMPORTE.has(tipo.id)
    const accesorio = n === 'timestamp'
      ? <button type="button" className={ENLACE} onClick={onAhora}>Ahora</button>
      : sugerida !== null ? <button type="button" className={ENLACE} onClick={() => onChange('fee_amount', sugerida)}>Usar la última: {formatAmount(sugerida)}</button>
        : importeFiat ? (totalSugerido !== null && valores.cost_amount !== totalSugerido
          ? <button type="button" className={`${ENLACE} whitespace-nowrap`} aria-label={`Usar el total: ${formatEur(totalSugerido)}`}
              onClick={() => onChange('cost_amount', totalSugerido)}>Usar {formatEur(totalSugerido)}</button> : null)
          : undefined
    const extra = esPrecio ? <p aria-live="polite" className="text-sm text-fg-muted">{textoPrecio(estadoPrecio, activo)}</p>
      : n === 'cost_amount' && FIAT_CON_IMPORTE.has(tipo.id) ? importeSugerido()
      : n === 'timestamp' ? (fechaFutura ? <p className="text-sm text-warning-ink">La fecha es futura: comprueba que sea correcta.</p> : null)
      : n === 'tx_hash' ? (hashMal ? <p role="alert" className="text-sm text-negative-ink">Solo letras, cifras y . _ : + / = -, hasta 128 caracteres.</p> : null)
      : saldoBajo(n)
    const reserva = esPrecio || n === 'timestamp' || n === 'tx_hash' || (n === 'cost_amount' && FIAT_CON_IMPORTE.has(tipo.id)) || (!!salida && n === salida.amount)
    return (
      <DynamicField field={esPrecio ? { ...field, label: 'Precio por unidad en EUR', hint: 'Si lo dejas vacío, se usa el precio de mercado del día.' }
        : importeFiat && estadoPrecio.tipo === 'sin_precio' ? { ...field, required: true } : field}
        value={valores[n]} onChange={v => onChange(n, v)} extra={reserva ? (extra ?? null) : undefined}
        activos={field.type === 'asset' ? activosDe(n) : undefined}
        wallets={field.type === 'wallet' ? walletsDe(n) : undefined}
        sufijo={field.type === 'number' ? sufijoDe(n) : undefined} accesorio={accesorio}
        aviso={textoAviso && salida && n === salida.amount ? idAviso : undefined}
        describedBy={importeFiat ? idPrecio : undefined} />
    )
  }

  return (
    <div className="p-5 grid gap-6 md:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="min-w-0 space-y-5">
        <div className="space-y-4">
          {filas.map(fila => (
            <div key={fila.map(f => f.name).join('-')} className={`grid gap-4 ${fila.length > 1 ? 'sm:grid-cols-2' : ''}`}>
              {fila.map(f => <div key={f.name} className="min-w-0">{campo(f)}</div>)}
            </div>
          ))}
        </div>

        {mas.length > 0 && (
          <section aria-labelledby="bloque-mas" className="border-t border-border pt-4">
            <h3 id="bloque-mas" className="text-base font-semibold text-fg">
              <button type="button" aria-expanded={abierto} aria-controls="bloque-mas-campos" onClick={() => setMasAbierto(!abierto)}
                className={`flex items-center gap-2 rounded-lg -mx-1 px-1 ${TACTIL} text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand`}>
                <ChevronDown size={18} aria-hidden="true" className={`transition-transform ${abierto ? '' : '-rotate-90'}`} />
                Más datos <span className="text-sm font-normal text-fg-muted">({mas.map(f => f.name === 'fee_asset' ? null : f.name === 'fee_amount' ? 'comisión' : f.name === 'tx_hash' ? 'hash' : f.name === 'notes' ? 'notas' : f.label.toLowerCase()).filter(Boolean).join(', ')}; opcional)</span>
              </button>
            </h3>
            <div id="bloque-mas-campos" hidden={!abierto} className="grid gap-4 pt-3 sm:grid-cols-2">
              {mas.map(f => <div key={f.name} className={`min-w-0 ${f.name === 'notes' || f.name === 'tx_hash' ? 'sm:col-span-2' : ''}`}>{campo(f)}</div>)}
            </div>
          </section>
        )}


        {aplicarATodas && (
          <div className="flex items-center gap-2">
            <input type="checkbox" id="applyToAll" checked={aplicarATodas.valor} onChange={e => aplicarATodas.onChange(e.target.checked)}
              className="w-5 h-5 rounded-lg accent-accent-blue" />
            <label htmlFor="applyToAll" className="text-sm text-fg-muted">
              Aplicar a todas las operaciones del tipo <span className="text-warning-ink mono">{aplicarATodas.etiqueta}</span>
              {aplicarATodas.filas !== undefined && <span className="text-fg-subtle"> ({textoFilas(aplicarATodas.filas)} de este tipo)</span>}
              {/* Cada pérdida se justifica por separado (#708): la marca no pasa a las demás filas. */}
              {aplicarATodas.valor && valores.perdida_justificada === true && (
                <span className="block text-warning-ink">«Pérdida justificada» solo se aplica a la primera fila: marca las demás en Fiscal, Operaciones, tras importar.</span>
              )}
            </label>
          </div>
        )}
      </div>

      <ResumenVivo resumen={resumen} calculando={calculando} sinCambios={tipo.fifoEffect === 'NO_EFFECT' && !['DEPOSIT_FIAT', 'WITHDRAW_FIAT'].includes(tipo.id)}
        ayuda={{ titulo: tipo.label, texto: tipo.helper, ejemplo: tipo.example, fiscal: tipo.fiscalHelper }} />
    </div>
  )
}
