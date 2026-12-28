import { AlertTriangle, Package, TrendingDown, TrendingUp } from 'lucide-react'
import type { ManualTxPreview, OperationType } from '../api/portfolio'
import { type WizardResult } from './OperationWizard'
import { formatAmount, formatEur, formatPrice, pnlColor } from '../utils/format'
import { useWalletsQuery } from '../hooks/useWallets'
import { conSigno, construirResumen, TRASLADA_LOTES } from './nuevaOperacion/resumenVivoLogic'
import { MOTIVO_SIMULACION_TARDA, SIMULACION_TARDIA } from './nuevaOperacion/useSimulacion'
import { getAppTimezone } from '../constants/timezone'

const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-ES')

/**
 * Pantalla de confirmación de «Nueva operación» (#551): qué se va a guardar (tipo,
 * fecha, wallets, lo que entra y sale) y su efecto con el motor FIFO real. Los
 * lotes, el coste y la ganancia o pérdida son los de la simulación del motor, los
 * mismos que tras guardar; sin ella no se enseña una aproximación por lote.
 */
export function ManualTxPreviewPanel({ preview, wizardResult, tipo }: {
  preview: ManualTxPreview
  wizardResult: WizardResult
  /** Tipo elegido (para el resumen); sin él, solo el efecto. */
  tipo?: OperationType
}) {
  const wallets = useWalletsQuery()
  const campos = wizardResult.fields
  const asset = String(campos.asset ?? campos.fee_asset ?? '').toUpperCase()
  const nombreWallet = (id: string) => wallets.find(w => w.id === id)?.name ?? null
  const efecto = preview.efecto ?? null
  // En un traspaso o una retirada el lote «nuevo» es el que se mueve, y el precio del día no cuenta.
  const mueve = tipo ? TRASLADA_LOTES.has(tipo.id) : false
  const resumen = tipo ? construirResumen({ tipo, campos, preview, calculando: false, saldo: null, nombreWallet }) : null
  const lineas = resumen?.cartera.filter(l => ['Entra', 'Sale', 'Comisión', 'Comisión de red'].includes(l.etiqueta)) ?? []
  // En un traspaso o una retirada, los consumos sin efecto son los lotes que se mueven; en el resto, consumos sin más.
  const consumos = efecto?.consumos.filter(c => !(mueve && c.tipoFiscal === 'NONE')) ?? []
  const movidos = mueve ? efecto?.consumos.filter(c => c.tipoFiscal === 'NONE') ?? [] : []
  const g = efecto?.gananciaPerdidaEur ?? null
  // El precio que se envía (el del día obtenido o el escrito) manda sobre el que consulta la vista previa.
  const precioMostrado = typeof campos.price_eur === 'number' ? campos.price_eur : preview.priceEur
  const activoNuevo = !!campos.activo_catalogo
  const marca = typeof campos.timestamp === 'string'
    ? new Date(campos.timestamp).toLocaleString('es-ES', { timeZone: getAppTimezone(), day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
  const origen = typeof campos.from_wallet === 'string' ? nombreWallet(campos.from_wallet) : null

  return (
    <div className="space-y-3">
      {tipo && (
        <section aria-label="Lo que se va a guardar" className="rounded-xl border border-border bg-background-tertiary/50 p-4 space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <p className="text-base font-semibold text-fg">{tipo.label}</p>
            <p className="text-sm text-fg-muted">{marca}</p>
          </div>
          {lineas.length > 0 && (
            <ul className="space-y-0.5">
              {lineas.map(l => (
                <li key={l.etiqueta + l.valor} className="flex flex-wrap items-baseline gap-x-2">
                  <span className={`mono text-lg font-semibold ${l.tono === 'positivo' ? 'text-positive-ink' : l.tono === 'negativo' ? 'text-negative-ink' : 'text-fg'}`}>{l.valor}</span>
                  {l.nota && <span className="text-sm text-fg-muted">{l.nota}</span>}
                  {l.etiqueta.startsWith('Comisión') && <span className="text-sm text-fg-muted">{l.etiqueta.toLowerCase()}</span>}
                </li>
              ))}
            </ul>
          )}
          {origen && !lineas.some(l => l.nota) && <p className="text-sm text-fg-muted">Wallet: <span className="text-fg">{origen}</span></p>}
        </section>
      )}

      {preview.warnings.map((w, i) => (
        <div key={i} className="flex items-start gap-2 p-3 bg-warning/5 border border-warning/20 rounded-lg text-sm text-warning-ink">
          <AlertTriangle size={14} aria-hidden="true" className="shrink-0 mt-0.5" />
          {w}
        </div>
      ))}

      {/* Precio por unidad del activo (una sola vez); no en depósitos y retiradas de EUR, que no lo tienen. */}
      {precioMostrado != null && !mueve && asset && asset !== 'EUR' && (
        <div className="flex items-center justify-between p-3 bg-background-tertiary rounded-lg text-sm">
          <span className="text-fg-muted">{typeof campos.price_eur === 'number' ? 'Precio por unidad' : 'Precio del día'} de {asset}</span>
          <span className="mono text-fg font-medium">{formatPrice(precioMostrado)}</span>
        </div>
      )}

      {!efecto && (
        <p className="p-3 bg-background-tertiary rounded-lg text-sm text-fg-muted">
          {activoNuevo ? 'Activo nuevo: el efecto en los lotes se calcula al guardar, cuando se registre.'
            : preview === SIMULACION_TARDIA ? MOTIVO_SIMULACION_TARDA
            : preview.motivoSinEfecto && preview.motivoSinEfecto !== 'sustituida' ? preview.motivoSinEfecto
              : 'El efecto en los lotes se calcula al guardar: ahora no se pudo calcular.'}
        </p>
      )}

      {efecto && !mueve && efecto.lotesNuevos.length > 0 && (
        <div className="p-3 bg-positive/5 border border-positive/20 rounded-lg">
          <p className="flex items-center gap-1.5 text-sm text-positive-ink font-medium mb-2"><Package size={14} aria-hidden="true" /> Lote que se abrirá</p>
          {efecto.lotesNuevos.map((l, i) => (
            <dl key={i} className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-fg-muted mb-0.5">Cantidad</dt><dd className="mono text-fg font-medium">{formatAmount(l.cantidad)} {l.asset}</dd></div>
              <div><dt className="text-fg-muted mb-0.5">Coste</dt><dd className="mono text-fg font-medium">{formatEur(l.costeBaseEur)}</dd></div>
            </dl>
          ))}
        </div>
      )}

      {movidos.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-fg-muted">Lotes que salen de la wallet de origen, con su coste y su fecha (incluida la comisión si se suma al coste)</p>
          {movidos.map((c, i) => (
            <div key={i} className="flex items-center justify-between gap-3 p-2.5 bg-background-tertiary rounded-lg text-sm">
              <span className="text-fg-muted mono">{fecha(c.loteAbiertoEn)}</span>
              <span className="mono text-fg">{formatAmount(c.cantidad)} {asset}</span>
              <span className="mono text-fg-muted">coste {formatEur(c.costeEur)}</span>
            </div>
          ))}
        </div>
      )}

      {/* Con una pérdida no computable (#708), lo que computa y lo que no, como el resumen vivo. */}
      {g !== null && resumen && consumos.some(c => c.tipoFiscal === 'NO_COMPUTABLE') && (
        <div className="p-3 rounded-lg text-sm border border-border bg-background-tertiary/50 space-y-1">
          <div className="flex items-center justify-between gap-3">
            <span className="text-fg-muted text-base">{resumen.fiscal.titulo}</span>
            <span className={`mono text-xl font-semibold ${resumen.fiscal.tono === 'positivo' ? 'text-positive-ink' : resumen.fiscal.tono === 'negativo' ? 'text-negative-ink' : 'text-fg'}`}>{resumen.fiscal.valor}</span>
          </div>
          <p className="text-fg-muted">{resumen.fiscal.detalle}</p>
        </div>
      )}
      {g !== null && consumos.some(c => c.tipoFiscal !== 'NONE') && !consumos.some(c => c.tipoFiscal === 'NO_COMPUTABLE') && (
        <div className={`flex items-center justify-between p-3 rounded-lg text-sm border ${g >= 0 ? 'bg-positive/5 border-positive/20' : 'bg-negative/5 border-negative/20'}`}>
          <span className="flex items-center gap-2 text-fg-muted text-base">
            {g >= 0 ? <TrendingUp size={16} aria-hidden="true" className="text-positive-ink" /> : <TrendingDown size={16} aria-hidden="true" className="text-negative-ink" />}
            {mueve ? 'Ganancia o pérdida de la comisión' : 'Ganancia o pérdida estimada'}
          </span>
          <span className={`mono text-xl font-semibold ${pnlColor(g)}`}>{conSigno(g)}</span>
        </div>
      )}

      {consumos.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-sm font-medium text-fg-muted">Lotes que se consumen (los más antiguos primero)</p>
          {consumos.map((c, i) => (
            <div key={i} className="flex items-center justify-between gap-3 p-2.5 bg-background-tertiary rounded-lg text-sm">
              {c.sinLote ? <span className="text-warning-ink">Sin lote</span> : <span className="text-fg-muted mono">{fecha(c.loteAbiertoEn)}</span>}
              <div className="flex flex-wrap gap-x-4 gap-y-1 items-center justify-end">
                <span className="mono text-fg">{formatAmount(c.cantidad)}</span>
                <span className="mono text-fg-muted">coste {formatEur(c.costeEur)}</span>
                {c.tipoFiscal === 'NO_COMPUTABLE'
                  ? <span className="mono text-fg-muted">{conSigno(c.gananciaPerdidaEur)} <span className="font-sans">no computa</span></span>
                  : <span className={`mono ${pnlColor(c.gananciaPerdidaEur)}`}>{conSigno(c.gananciaPerdidaEur)}</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
