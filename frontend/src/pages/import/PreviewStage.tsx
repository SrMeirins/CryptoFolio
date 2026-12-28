import { AlertTriangle, Play, CheckCircle2, Upload, History } from 'lucide-react'
import { WithdrawalDestinations } from './WithdrawalDestinations'
import { LANG_LABELS } from './types'
import { UnknownOperationsCard } from './UnknownOperationsCard'
import { TransactionsTable } from './TransactionsTable'
import type { PreviewResult, DepositReview, ResultadoExistentes, WizardResult } from './types'
import { LlegadasTraspaso } from './LlegadasTraspaso'
import { FilasExcluidas } from './FilasExcluidas'
import { cardClasses, buttonClasses, Notice } from '../../components/ui'
import { loteIlegible, nadaQueImportar, newTransactions, newWithdrawals, txKey } from './reviewSelection'
import { EXCHANGE_LABEL, textoPendiente } from './wizard'
import { ExchangeBadge } from './ExchangeBadge'
import { RetiradasCard } from './RetiradasCard'
import { RecuentoRetiradas, retiradasQueCompleta } from './RecuentoRetiradas'
import { LoteCard } from './LoteCard'
import { ZonaHorariaCard, type ZonaArchivo } from './ZonaHorariaCard'
import { EncajeCard } from './EncajeCard'
import { RetirosExistentes } from './RetirosExistentes'
import { periodoArchivo, textoNadaNuevo } from './revisionTextos'
import { formatNumber } from '../../utils/format'

export function PreviewStage({
  preview, showTxTable, setShowTxTable, txPage, setTxPage, txPageSize,
  resolvedOps, withdrawalDestinations, depositCosts,
  onWithdrawalDestination, onDepositCost, onIgnoreOp, onCatalog, onConfirm, error, onReset, onVerHistorial,
  exchange, onCambiarExchange, onLeerComo, onQuitarArchivo, cambiando, retiradasNombre, onRetiradas, onGuardarExistentes,
  zonas = [], comprobandoZona = false, onCambiarZona = () => {},
}: {
  preview: PreviewResult
  showTxTable: boolean
  setShowTxTable: (v: boolean) => void
  txPage: number
  setTxPage: (v: number) => void
  txPageSize: number
  resolvedOps: Record<string, WizardResult>
  withdrawalDestinations: Record<string, string>
  depositCosts: Record<string, number | null>
  onWithdrawalDestination: (asset: string, walletId: string) => void
  onDepositCost: (txKey: string, price: number | null) => void
  onIgnoreOp: (op: string) => void
  onCatalog: (op: string) => void
  onConfirm: () => void
  /** Error de la última acción (p. ej. depósitos sin coste al confirmar), visible en esta pantalla (#316). */
  error: string | null
  onReset: () => void
  onVerHistorial: () => void
  exchange: 'binance' | 'bitvavo'
  /** Vuelve a leer el archivo con otro exchange (#318). */
  onCambiarExchange: (ex: 'binance' | 'bitvavo') => void
  /** Lote (#326): «Leer como…» y quitar un archivo concreto. */
  onLeerComo: (indice: number, ex: 'binance' | 'bitvavo') => void
  onQuitarArchivo: (indice: number) => void
  cambiando: boolean
  /** Historial de retiradas de Binance aportado (#320). */
  retiradasNombre: string | null
  onRetiradas: (file: File | null) => void
  /** Retiros ya importados (#330): guarda direcciones y destinos cambiados. */
  onGuardarExistentes: (reasignaciones: Record<string, string>) => Promise<ResultadoExistentes>
  /** Zona horaria de los CSV de Binance (#599): detectada y elegible. */
  zonas?: ZonaArchivo[]
  comprobandoZona?: boolean
  onCambiarZona?: (indice: number, desfase: number) => void
}) {
  const hasUnresolved = preview.validation.unknownOperations.some(op => !resolvedOps[op] || resolvedOps[op].operationTypeId === '')

  // Solo lo nuevo (#316): las filas ya importadas no se vuelven a revisar.
  const withdrawals = newWithdrawals(preview)
  const withdrawalTxKeys = withdrawals.map(txKey)
  const hasUnassignedWithdrawals = withdrawalTxKeys.some(k => !withdrawalDestinations[k])

  // Los depósitos a revisar los calcula el backend (nuevos y pendientes de la BD), con su precio histórico.
  const depositsForPanel: DepositReview[] = preview.depositReviews
  const allDepositsReviewedInPanel = depositsForPanel.length === 0 ||
    depositsForPanel.every(d => d.txKey in depositCosts)

  const hasAnythingToDo = preview.newCount > 0 || depositsForPanel.length > 0 || preview.validation.unknownOperations.length > 0
  const isBlocked = hasUnresolved || hasUnassignedWithdrawals || !allDepositsReviewedInPanel || !hasAnythingToDo
  const newTxs    = newTransactions(preview)
  const otro = exchange === 'binance' ? 'bitvavo' : 'binance'
  const deteccion = preview.deteccion
  const archivos = preview.archivos ?? []
  const esLote = archivos.length > 1
  const hayBinance = esLote ? archivos.some(a => a.exchange === 'binance' && a.estado !== 'no_reconocido') : exchange === 'binance'
  const chip = (
    <div className="flex items-center gap-2 flex-wrap text-sm">
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2 py-1 text-fg-muted">
        <ExchangeBadge exchange={exchange} size={16} />
        {deteccion?.reconocido === false ? 'Leído como' : 'Detectado:'} <span className="text-fg font-medium">{EXCHANGE_LABEL[exchange]}</span>
        {preview.validation.detectedLanguage !== 'unknown' && <> · {LANG_LABELS[preview.validation.detectedLanguage]?.toLowerCase() ?? preview.validation.detectedLanguage}</>}
      </span>
      <button type="button" onClick={() => onCambiarExchange(otro)} disabled={cambiando}
        className="text-brand hover:underline disabled:opacity-50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand/60 rounded">
        Cambiar a {EXCHANGE_LABEL[otro]}
      </button>
    </div>
  )
  const faltan = textoPendiente({
    retiros: withdrawalTxKeys.filter(k => !withdrawalDestinations[k]).length,
    depositos: depositsForPanel.filter(d => !(d.txKey in depositCosts)).length,
    operaciones: preview.validation.unknownOperations.filter(op => !resolvedOps[op] || resolvedOps[op].operationTypeId === '').length,
  })

  // Archivo no reconocido: se explica qué cabeceras se esperaban y se ofrece elegir (#318).
  if (deteccion && !deteccion.reconocido) {
    return (
      <div className={cardClasses('md', 'space-y-4')} role="alert">
        <div className="flex items-start gap-3">
          <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h2 className="font-semibold text-fg">No reconocemos el formato de este archivo</h2>
            <p className="text-sm text-fg-muted">Revisa que sea la exportación del historial de transacciones. Las cabeceras esperadas son:</p>
            <ul className="text-sm text-fg-muted space-y-1 mt-2">
              <li><span className="font-medium text-fg">Binance:</span> {deteccion.esperadas.binance}</li>
              <li><span className="font-medium text-fg">Bitvavo:</span> {deteccion.esperadas.bitvavo}</li>
            </ul>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" onClick={() => onCambiarExchange('binance')} disabled={cambiando} className={buttonClasses('secondary', 'sm')}>Leer como Binance</button>
          <button type="button" onClick={() => onCambiarExchange('bitvavo')} disabled={cambiando} className={buttonClasses('secondary', 'sm')}>Leer como Bitvavo</button>
          <button type="button" onClick={onReset} className={buttonClasses('ghost', 'sm')}>Subir otro archivo</button>
        </div>
      </div>
    )
  }

  const loteCard = esLote && (
    <LoteCard archivos={archivos} repetidas={preview.repetidasEnLote ?? 0} cambiando={cambiando}
      onLeerComo={onLeerComo} onQuitar={onQuitarArchivo} />
  )
  const excluidas = preview.excluidas ?? []
  // Ninguna fila se puede importar y ninguna estaba ya importada: no es un éxito.
  const soloExcluidas = excluidas.length > 0 && preview.duplicateCount === 0
  const excluidasCard = <FilasExcluidas filas={excluidas} sinResto={nadaQueImportar(preview)} />
  const zonaCard = <ZonaHorariaCard zonas={zonas} comprobando={comprobandoZona} cambiando={cambiando} onCambiar={onCambiarZona} />

  // Lote sin ningún archivo legible (#326): el motivo de cada uno y qué hacer.
  if (loteIlegible(preview)) {
    return (
      <div className="space-y-4">
        <div className={cardClasses('md', 'flex items-start gap-3')} role="alert">
          <AlertTriangle size={18} className="text-warning shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-2">
            <h2 className="font-semibold text-fg">No se ha podido leer ningún archivo del lote</h2>
            <p className="text-sm text-fg-muted">Revisa que sean exportaciones del historial de transacciones, o fuerza el exchange de cada uno con «Leer como…».</p>
            <button type="button" onClick={onReset} className={buttonClasses('ghost', 'sm')}>Empezar de nuevo</button>
          </div>
        </div>
        {loteCard}
      </div>
    )
  }

  const existentes = preview.existentes ?? []
  const existentesCard = existentes.length > 0 && <RetirosExistentes existentes={existentes} onGuardar={onGuardarExistentes} />
  // Cuántas retiradas completa el lote, antes de confirmar (#659); solo con un historial de retiradas aportado.
  const recuentoRetiradas = retiradasNombre !== null && retiradasQueCompleta(preview) > 0 && <RecuentoRetiradas preview={preview} />

  // Nada nuevo, pero hay retiros ya importados que completar (#330): esa es la revisión.
  if (nadaQueImportar(preview) && existentes.length > 0) {
    return (
      <div className="space-y-4">
        {archivos.length > 0 && (
          <p className="text-sm text-fg-muted" role="status">No hay transacciones nuevas que importar; sí puedes completar retiros que ya estaban importados.</p>
        )}
        {excluidasCard}
        {recuentoRetiradas}
        {existentesCard}
        {loteCard}
      </div>
    )
  }

  // Solo historiales de retiradas y ningún retiro que completar.
  if (archivos.length === 0) {
    return (
      <div className={cardClasses('md', 'text-center space-y-3 py-10')} role="status">
        <CheckCircle2 size={32} className="mx-auto text-positive" aria-hidden="true" />
        <h2 className="text-lg font-semibold text-fg">No hay retiros que completar</h2>
        <p className="text-sm text-fg-muted">Los retiros de Binance ya importados no coinciden con este historial de retiradas o ya tienen su dirección.</p>
        <button type="button" onClick={onReset} className={buttonClasses('secondary', 'sm', 'mx-auto flex gap-1.5')}><Upload size={13} aria-hidden="true" /> Subir otro archivo</button>
      </div>
    )
  }

  if (nadaQueImportar(preview)) {
    const range = preview.validation.dateRange
    // Filas importadas antes de #374 que este archivo puede completar.
    const faltan = preview.originalRowsMissing ?? 0
    return (
      <div className="space-y-4">
        <div className={cardClasses('md', 'text-center space-y-4 py-10')} role="status">
          {soloExcluidas
            ? <AlertTriangle size={36} className="mx-auto text-warning" aria-hidden="true" />
            : <CheckCircle2 size={36} className="mx-auto text-positive" aria-hidden="true" />}
          <div className="space-y-1">
            {!esLote && <div className="flex justify-center mb-2">{chip}</div>}
            <h2 className="text-lg font-semibold text-fg">{soloExcluidas ? 'No hay nada que importar' : 'Ya está todo importado'}</h2>
            <p className="text-sm text-fg-muted">
              {soloExcluidas
                ? 'Ninguna fila del archivo se puede importar; abajo está el motivo de cada una.'
                : textoNadaNuevo(preview.duplicateCount, esLote, periodoArchivo(range))}
            </p>
          </div>
          {faltan > 0 && (
            <p className="text-sm text-fg-muted">
              {faltan === 1 ? 'Una fila se importó' : `${faltan} filas se importaron`} antes de guardar las filas originales del archivo. Puedes completarlas sin importar nada nuevo.
            </p>
          )}
          <div className="flex items-center justify-center gap-2 flex-wrap">
            {faltan > 0 && (
              <button type="button" onClick={onConfirm} className={buttonClasses('primary', 'sm', 'flex gap-1.5')}>Completar filas originales</button>
            )}
            <button type="button" onClick={onReset} className={buttonClasses(faltan > 0 ? 'secondary' : 'primary', 'sm', 'flex gap-1.5')}><Upload size={13} aria-hidden="true" /> Subir otro archivo</button>
            <button type="button" onClick={onVerHistorial} className={buttonClasses('secondary', 'sm', 'flex gap-1.5')}><History size={13} aria-hidden="true" /> Ver en Historial</button>
          </div>
        </div>
        {excluidasCard}
        {loteCard}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-negative/30 bg-negative/5 px-4 py-3 text-sm text-negative">
          <AlertTriangle size={15} className="shrink-0 mt-0.5" aria-hidden="true" /> {error}
        </p>
      )}
      <div className={cardClasses('md', 'space-y-4')}>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 className="font-medium text-sm">{esLote ? `Resumen del lote · ${archivos.length} archivos` : 'Resumen del archivo'}</h2>
          {!esLote && chip}
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
          <div className="bg-background-tertiary rounded-lg p-3 text-center">
            <div className="text-2xl font-bold mono text-positive">{formatNumber(preview.newCount, 0)}</div>
            <div className="text-sm text-fg-muted mt-1">{preview.newCount === 1 ? 'Operación nueva' : 'Operaciones nuevas'}</div>
          </div>
          <div className="bg-background-tertiary rounded-lg p-3 text-center">
            <div className="text-2xl font-bold mono text-fg-muted">{formatNumber(preview.duplicateCount, 0)}</div>
            <div className="text-sm text-fg-muted mt-1">Repetidas (ya importadas)</div>
          </div>
          <div className="col-span-2 md:col-span-1 bg-background-tertiary rounded-lg p-3 text-center">
            <div className="text-base font-medium text-fg">{periodoArchivo(preview.validation.dateRange) ?? 'Sin fechas'}</div>
            <div className="text-sm text-fg-muted mt-1">Periodo del archivo</div>
          </div>
        </div>

        {preview.validation.warnings.map((w, i) => (
          <Notice key={i} tipo="aviso" compact>{w}</Notice>
        ))}
        {preview.validation.info.map((msg, i) => (
          <Notice key={i} tipo="informacion" compact>{msg}</Notice>
        ))}
      </div>

      {excluidasCard}

      {preview.validation.unknownOperations.length > 0 && (
        <UnknownOperationsCard
          unknownOperations={preview.validation.unknownOperations}
          resolvedOps={resolvedOps}
          unknownOperationSamples={preview.unknownOperationSamples}
          onIgnoreOp={onIgnoreOp}
          onCatalog={onCatalog}
        />
      )}

      {preview.newCount > 0 && (
        <TransactionsTable
          newCount={preview.newCount}
          newTxs={newTxs}
          showTxTable={showTxTable}
          setShowTxTable={setShowTxTable}
          txPage={txPage}
          setTxPage={setTxPage}
          txPageSize={txPageSize}
        />
      )}

      {preview.encaje && <EncajeCard cobertura={preview.encaje.cobertura} cambios={preview.encaje.cambios} />}

      {loteCard}

      {zonaCard}

      {recuentoRetiradas}

      {existentesCard}

      {hayBinance && withdrawals.length > 0 && (
        <RetiradasCard resumen={preview.retiradas} nombre={retiradasNombre} cargando={cambiando}
          onAnadir={f => onRetiradas(f)} onQuitar={() => onRetiradas(null)} />
      )}

      <LlegadasTraspaso llegadas={preview.llegadasTraspaso ?? []} />

      {(withdrawals.length > 0 || depositsForPanel.length > 0) && (
        <WithdrawalDestinations
          withdrawals={withdrawals}
          destinations={withdrawalDestinations}
          onAssign={onWithdrawalDestination}
          deposits={depositsForPanel}
          depositCosts={depositCosts}
          onSetDepositCost={onDepositCost}
        />
      )}

      {/* Barra fija con lo que falta y la acción (#318) */}
      <div className="sticky bottom-0 z-20 -mx-1 px-4 py-3 rounded-xl border border-border bg-background-card/95 backdrop-blur flex items-center justify-between gap-3 flex-wrap shadow-[0_-8px_24px_-16px_rgb(0_0_0/0.5)]">
        <p className={`text-sm ${faltan ? 'text-warning-ink' : 'text-fg-muted'}`} aria-live="polite">
          {faltan
            ?? (!hasAnythingToDo
              ? 'No hay operaciones nuevas ni depósitos que actualizar'
              : preview.newCount === 0
                ? 'Se actualizarán los costes de los depósitos y se recalcularán tus ganancias y pérdidas'
                : `Se importarán ${formatNumber(preview.newCount, 0)} ${preview.newCount === 1 ? 'operación' : 'operaciones'} y se recalcularán tus ganancias y pérdidas`)}
        </p>
        <button type="button" onClick={onConfirm} disabled={isBlocked} className={buttonClasses('primary', 'md', 'flex')}>
          <Play size={14} aria-hidden="true" />
          {preview.newCount === 0 && depositsForPanel.length > 0 ? 'Guardar costes y recalcular' : 'Confirmar e importar'}
        </button>
      </div>
    </div>
  )
}
