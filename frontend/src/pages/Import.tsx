import { useState, useRef, useEffect } from 'react'
import { NuevaOperacionButton } from '../components/nuevaOperacion/NuevaOperacionButton'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { OperationWizard } from '../components/OperationWizard'
import { useNavigate } from 'react-router-dom'
import { UploadZone } from './import/UploadZone'
import { PreviewStage } from './import/PreviewStage'
import { ProgressStage } from './import/ProgressStage'
import { ImportsList } from './import/ImportsList'
import { PendingDepositsPanel } from './import/PendingDepositsPanel'
import { RendimientosSinPrecioPanel } from './import/RendimientosSinPrecioPanel'
import { AdvancedSection } from './import/AdvancedSection'
import { resueltasParaEnviar } from './import/resueltas'
import type { PreviewResult, ProgressEvent, ResultadoExistentes } from './import/types'
import { invalidateTransactionQueries } from '../utils/queryInvalidation'
import { exigirExito } from '../utils/exigirExito'
import { importacionGuardadaConError } from './import/progreso'
import { portfolioApi } from '../api/portfolio'
import { waitForImportCommit, readProgressStream } from './import/importStream'
import { useWithdrawalDestinations, useDepositCosts, useResolvedOps, clearImportSessionStorage, FIRMA_KEY } from './import/useImportSessionState'
import { cardClasses, PageHeader, QueryError } from '../components/ui'
import { ImportStepper } from './import/ImportStepper'
import { pasoDeStage, tituloPaso, type Paso } from './import/wizard'
import { navIcon } from '../constants/navigation'
import { anadirASeleccion, clasificarArchivo, firmaLote, indicesAConfirmar, type ArchivoSel } from './import/lote'
import { desfaseDetectado, type DeteccionZona } from './import/zonaHoraria'
import { useAvisoSalida } from './import/useAvisoSalida'
import { hayTrabajoEnRevision } from './import/trabajoEnRevision'
import { useTituloImportacion } from './import/useTituloImportacion'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { failure } from '../utils/queryFailure'
import { AvisoWallets } from './import/AvisoWallets'
import { avisoWallets } from './import/avisoWalletsEstado'
import { useSetupSeen } from '../hooks/useSetupSeen'

/** Exchange con que se leyó el archivo i del lote (o el único). */
function exchangeDeArchivo(preview: PreviewResult, i: number): 'binance' | 'bitvavo' | null {
  const archivos = preview.archivos ?? []
  if (archivos.length === 0) return preview.exchange ?? 'binance'
  const a = archivos.find(x => x.indice === i)
  return a && a.estado !== 'no_reconocido' ? a.exchange : null
}

export function ImportPage() {
  const queryClient = useQueryClient()
  const navigate    = useNavigate()
  const fileRef     = useRef<HTMLInputElement>(null)
  // Archivos elegidos (#326): historiales de transacciones y de retiradas, con su exchange.
  const [seleccion, setSeleccion] = useState<ArchivoSel[]>([])

  const [stage, setStage] = useState<'upload' | 'preview' | 'catalog' | 'progress' | 'done'>('upload')
  // Exchange detectado por el backend en la vista previa (#318); «Cambiar» lo fuerza.
  const [exchange, setExchange] = useState<'binance' | 'bitvavo'>('binance')
  const [dragOver, setDragOver] = useState(false)
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState<string | null>(null)
  const [preview, setPreview]   = useState<PreviewResult | null>(null)
  const [catalogingOp, setCatalogingOp] = useState<string | null>(null)
  const [resolvedOps, setResolvedOps]   = useResolvedOps()
  const [confirmandoReinicio, setConfirmandoReinicio] = useState(false)
  const [withdrawalDestinations, setWithdrawalDestinations] = useWithdrawalDestinations()
  const [depositCosts, setDepositCosts] = useDepositCosts()
  const [progressLog, setProgressLog] = useState<ProgressEvent[]>([])
  const [inicioImport, setInicioImport] = useState(0)
  const [showTxTable, setShowTxTable] = useState(false)
  const [txPage, setTxPage]           = useState(0)
  // Detección de la zona horaria de los CSV de Binance en curso (#599).
  const [comprobandoZona, setComprobandoZona] = useState(false)
  const TX_PAGE_SIZE = 20

  const importsQ = useQuery({
    queryKey: ['imports'],
    queryFn: portfolioApi.getImports,
  })
  const { data: imports = [] } = importsQ
  // Consejo de wallets (#727): solo en «Subir»; si falla una consulta, no se muestra.
  const walletsQ = useQuery({ queryKey: ['wallets'], queryFn: portfolioApi.getWallets })
  const { setupSeen, markSetupSeen } = useSetupSeen()
  const walletsPropias = walletsQ.isSuccess ? walletsQ.data.filter(w => !w.is_system).length : null
  // Con importaciones solo avisa si hay retiros sin destino (#724): el mismo filtro del Historial.
  const hayImportaciones = importsQ.isSuccess && imports.length > 0
  const retirosQ = useQuery({
    queryKey: ['transactions', 'retiros-sin-destino'],
    queryFn: () => portfolioApi.getTransactions({ destination_pending: 'true', limit: '1' }),
    enabled: hayImportaciones,
  })
  const aviso = avisoWallets({
    walletsPropias,
    importaciones: importsQ.isSuccess ? imports.length : null,
    retirosPendientes: retirosQ.isSuccess ? retirosQ.data.total : null,
    descartado: setupSeen,
  })
  // Con wallets propias el consejo ya no vuelve aunque luego se borren.
  useEffect(() => {
    if (walletsPropias !== null && walletsPropias > 0 && !setupSeen) markSetupSeen()
  }, [walletsPropias, setupSeen, markSetupSeen])

  // Mientras importa: aviso al salir y progreso en el título de la pestaña (#324).
  // También en la revisión si ya hay decisiones o asignaciones que se perderían (#725).
  const hayTrabajo = hayTrabajoEnRevision(stage, { resolvedOps, withdrawalDestinations, depositCosts })
  const avisoSalida = useAvisoSalida(stage === 'progress' || hayTrabajo)
  useTituloImportacion(progressLog, stage === 'progress' || stage === 'done')

  const pendingQ = useQuery({
    queryKey: ['pending-deposits'],
    queryFn: portfolioApi.getPendingDeposits,
  })
  const { data: pendingDeposits = [] } = pendingQ
  const hasPendingDeposits = pendingDeposits.length > 0
  // Rendimientos sin precio (#707): no bloquean la importación.
  const sinPrecioQ = useQuery({
    queryKey: ['rendimientos-sin-precio'],
    queryFn: portfolioApi.getRendimientosSinPrecio,
  })
  const rendimientosSinPrecio = sinPrecioQ.data ?? []

  // Analiza la selección (uno o varios archivos, #326). Sin exchange forzado, el backend lo detecta.
  async function analizar(sel: ArchivoSel[]) {
    const tx = sel.filter(s => s.tipo === 'transacciones')
    // Solo historiales de retiradas también vale: completan los retiros ya importados (#330).
    if (sel.length === 0) { setSeleccion(sel); setError('Añade al menos un archivo'); return }
    setError(null)
    setLoading(true)
    setSeleccion(sel)

    // Otra selección: las asignaciones de la sesión eran de la anterior (#318). La misma: se conservan.
    const firma = firmaLote(sel)
    let anterior: string | null = null
    try { anterior = sessionStorage.getItem(FIRMA_KEY) } catch { /* sin almacenamiento */ }
    if (anterior !== firma) {
      setWithdrawalDestinations({})
      setDepositCosts({})
      setResolvedOps({})
      try { sessionStorage.setItem(FIRMA_KEY, firma) } catch { /* sin almacenamiento */ }
    }

    try {
      const form = new FormData()
      tx.forEach(f => form.append('files', f.file))
      sel.filter(s => s.tipo === 'retiradas').forEach(f => form.append('withdrawals', f.file))
      if (tx.some(f => f.forzado)) form.append('exchanges', JSON.stringify(tx.map(f => f.forzado)))
      if (tx.some(f => f.desfase != null)) form.append('desfases', JSON.stringify(tx.map(f => f.desfase ?? null)))
      const res  = await fetch('/api/imports/preview', { method: 'POST', body: form })
      const body: unknown = await res.json()

      if (!res.ok) {
        setError((body as { error?: string }).error || 'No se pudo analizar el archivo. Vuelve a intentarlo.')
        return
      }

      const data = body as PreviewResult
      setPreview(data)
      setExchange(data.exchange ?? 'binance')
      setStage('preview')
      // Zona horaria de los CSV de Binance aún sin comprobar (#599), en segundo plano.
      if (tx.some((f, i) => exchangeDeArchivo(data, i) === 'binance' && !f.zona)) void detectarZonas(sel, data)
    } catch {
      setError('No se pudieron leer los archivos. Comprueba que la aplicación sigue en marcha y vuelve a intentarlo.')
    } finally {
      setLoading(false)
    }
  }

  // Zona horaria de los CSV de Binance (#599): se compara con el mercado y, si la
  // detección es clara y difiere, se vuelve a leer el lote con esa zona.
  async function detectarZonas(sel: ArchivoSel[], data: PreviewResult) {
    const tx = sel.filter(s => s.tipo === 'transacciones')
    setComprobandoZona(true)
    try {
      const form = new FormData()
      tx.forEach(f => form.append('files', f.file))
      form.append('exchanges', JSON.stringify(tx.map((_, i) => exchangeDeArchivo(data, i))))
      const res = await fetch('/api/imports/zona-horaria', { method: 'POST', body: form })
      if (!res.ok) return
      const { archivos } = await res.json() as { archivos: { deteccion: DeteccionZona | null }[] }
      let cambia = false
      const porId = new Map(tx.map((f, i) => {
        const deteccion = archivos[i]?.deteccion
        if (!deteccion) return [f.id, f] as const
        const d = desfaseDetectado(deteccion)
        const nuevo = !f.desfaseManual && d !== null && d !== (f.desfase ?? 0) ? d : f.desfase
        if (nuevo !== f.desfase) cambia = true
        return [f.id, { ...f, zona: deteccion, desfase: nuevo }] as const
      }))
      const sig = sel.map(s => porId.get(s.id) ?? s)
      setSeleccion(sig)
      if (cambia) await analizar(sig)
    } catch {
      // Sin conexión: la zona queda sin comprobar y se puede elegir a mano.
    } finally {
      setComprobandoZona(false)
    }
  }

  // Zona elegida a mano para un archivo (#599): se vuelve a leer con ella.
  function cambiarZona(indice: number, desfase: number) {
    const objetivo = transacciones[indice]
    if (objetivo) void analizar(seleccion.map(s => (s.id === objetivo.id ? { ...s, desfase, desfaseManual: true } : s)))
  }

  // Archivos soltados o elegidos: se clasifican (transacciones o retiradas) y se añaden a la
  // selección. Con un único historial en una selección vacía se analiza directamente, como siempre.
  async function handleFiles(files: File[]) {
    setError(null)
    const nuevos = await Promise.all(files.map(clasificarArchivo))
    const { seleccion: sig, error: err } = anadirASeleccion(seleccion, nuevos)
    if (err) { setError(err); return }
    const soloUnoDeTx = nuevos.filter(n => n.tipo === 'transacciones').length === 1
    const soloRetiradas = nuevos.every(n => n.tipo === 'retiradas')
    if (seleccion.length === 0 && (soloUnoDeTx || soloRetiradas)) { await analizar(sig); return }
    setSeleccion(sig)
  }

  const transacciones = seleccion.filter(s => s.tipo === 'transacciones')
  const retiradasSel = seleccion.filter(s => s.tipo === 'retiradas')

  // «Leer como…» de un archivo del lote (índice entre los de transacciones).
  function leerComo(indice: number, ex: 'binance' | 'bitvavo') {
    const objetivo = transacciones[indice]
    if (objetivo) void analizar(seleccion.map(s => (s.id === objetivo.id ? { ...s, forzado: ex } : s)))
  }

  function quitarArchivo(indice: number) {
    const objetivo = transacciones[indice]
    if (!objetivo) return
    const sig = seleccion.filter(s => s.id !== objetivo.id)
    if (sig.some(s => s.tipo === 'transacciones')) { void analizar(sig); return }
    setSeleccion(sig)
    setPreview(null)
    setStage('upload')
  }

  // Añadir o quitar historiales de retiradas desde la revisión: se relee el lote.
  function cambiarRetiradas(file: File | null) {
    if (!file) { void analizar(seleccion.filter(s => s.tipo !== 'retiradas')); return }
    void clasificarArchivo(file).then(n => {
      const { seleccion: sig, error: err } = anadirASeleccion(seleccion, [{ ...n, tipo: 'retiradas', exchange: 'binance' }])
      if (err) { setError(err); return }
      void analizar(sig)
    })
  }

  // Retiros ya importados (#330): guarda direcciones y los destinos cambiados, con los mismos archivos.
  async function guardarExistentes(reasignaciones: Record<string, string>): Promise<ResultadoExistentes> {
    const form = new FormData()
    transacciones.forEach(f => form.append('files', f.file))
    retiradasSel.forEach(f => form.append('withdrawals', f.file))
    if (transacciones.length > 0) form.append('exchanges', JSON.stringify((preview?.archivos ?? []).map(a => a.exchange)))
    form.append('reasignaciones', JSON.stringify(reasignaciones))
    const res = await fetch('/api/imports/retiros-existentes', { method: 'POST', body: form })
    const body = await res.json() as ResultadoExistentes & { error?: string }
    if (!res.ok) throw new Error(body.error || 'No se pudieron guardar los retiros')
    invalidateTransactionQueries(queryClient, { includeImports: true })
    return body
  }

  function finishImportSuccess() {
    setStage('done')
    invalidateTransactionQueries(queryClient, { includeImports: true })
    clearImportSessionStorage()
  }

  async function handleConfirm() {
    if (!preview || transacciones.length === 0) return
    // Solo se envían los archivos con algo nuevo, con el exchange con que se leyeron (#326).
    const archivos = preview.archivos ?? []
    const indices = indicesAConfirmar(archivos)
    if (indices.length === 0) { setError('Ningún archivo del lote se puede importar.'); return }

    // Solo los depósitos que el backend pide revisar: nuevos del archivo y pendientes de la BD (#316).
    const unreviewedDeposits = (preview?.depositReviews ?? []).some(d => !(d.txKey in depositCosts))
    if (unreviewedDeposits) {
      setStage('preview')
      setError('Asigna el coste de adquisición de todos los depósitos externos en el panel de revisión.')
      return
    }

    setStage('progress')
    setProgressLog([])
    setInicioImport(Date.now())

    const form = new FormData()
    indices.forEach(i => form.append('files', transacciones[i].file))
    retiradasSel.forEach(f => form.append('withdrawals', f.file))
    form.append('exchanges', JSON.stringify(indices.map(i => archivos.find(a => a.indice === i)?.exchange ?? exchange)))
    // Zona horaria elegida de cada CSV de Binance (#599).
    form.append('desfases', JSON.stringify(indices.map(i => transacciones[i].desfase ?? null)))
    if (Object.keys(resolvedOps).length > 0)
      form.append('resolvedOperations', JSON.stringify(resueltasParaEnviar(resolvedOps)))
    if (Object.keys(withdrawalDestinations).length > 0)
      form.append('withdrawalDestinations', JSON.stringify(withdrawalDestinations))
    if (Object.keys(depositCosts).length > 0)
      form.append('depositCosts', JSON.stringify(depositCosts))

    const prevImportCount = imports.length
    let sawTerminal = false

    try {
      const res = await fetch('/api/imports/confirm', { method: 'POST', body: form })

      if (!res.ok) {
        const err = await res.json()
        setProgressLog([{ phase: 'error', message: err.error || 'No se pudo completar la importación. Vuelve a intentarlo.' }])
        return
      }

      sawTerminal = await readProgressStream(res, event => {
        setProgressLog(prev => [...prev, { ...event, t: Date.now() }])
        if (event.phase === 'done') finishImportSuccess()
        // Operaciones guardadas pero FIFO sin recalcular (#703): la lista, el historial y la cartera cambiaron.
        else if (importacionGuardadaConError(event)) invalidateTransactionQueries(queryClient, { includeImports: true })
      })
    } catch {
      // El stream se cortó sin emitir done/error. No asumimos fallo: el backend puede
      // haber terminado igualmente (la importación y el FIFO se comitean en servidor).
      // Se confirma consultando si la importación quedó registrada.
    }

    if (!sawTerminal) {
      const commitado = await waitForImportCommit(prevImportCount)
      if (commitado) {
        finishImportSuccess()
        setProgressLog(prev => [...prev, {
          phase: 'done',
          message: 'Importación completada. La conexión con el navegador se perdió durante el cálculo de precios, pero las transacciones se guardaron correctamente. Recarga la vista para ver el resultado.'
        }])
      } else {
        setProgressLog(prev => [...prev, {
          phase: 'error',
          message: 'Error de conexión: no se ha podido confirmar la importación. Revisa la lista de importaciones antes de reintentar.'
        }])
      }
    }
  }

  // Volver a un paso anterior desde el indicador (#318): a Subir sin perder lo asignado.
  function irAPaso(paso: Paso) {
    if (paso !== 'subir') return
    if (stage === 'done') { handleReset(); return }
    setStage('upload')
    setPreview(null)
    setError(null)
    if (fileRef.current) fileRef.current.value = ''
  }

  // «Empezar de nuevo» descarta lo asignado: con trabajo hecho pide confirmación (#725).
  function pedirReinicio() {
    if (hayTrabajo) setConfirmandoReinicio(true)
    else handleReset()
  }

  function handleReset() {
    setConfirmandoReinicio(false)
    setStage('upload')
    setPreview(null)
    setError(null)
    setProgressLog([])
    setResolvedOps({})
    setWithdrawalDestinations({})
    setDepositCosts({})
    setSeleccion([])
    if (fileRef.current) fileRef.current.value = ''
    clearImportSessionStorage()
  }

  async function handleDelete(id: string) {
    try {
      // Si el FIFO no se recalcula, la importación sigue entera (#703): el fallo llega como success:false.
      exigirExito(await portfolioApi.deleteImport(id), 'La importación no se ha deshecho. Vuelve a intentarlo.')
    } finally {
      // También tras un fallo: la lista y el historial se vuelven a leer del servidor.
      invalidateTransactionQueries(queryClient, { includeImports: true })
    }
  }

  const falloImport = failure(importsQ, pendingQ, sinPrecioQ)
  return (
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      <PageHeader
        icon={navIcon('/import')}
        title={tituloPaso(stage)}
        subtitle="CSV de Binance y Bitvavo, y operaciones manuales"
        actions={<>
          <NuevaOperacionButton />
          {stage !== 'upload' && stage !== 'progress' && (
            <button type="button" onClick={pedirReinicio} className="text-sm text-fg-muted hover:text-fg transition-colors">
              Empezar de nuevo
            </button>
          )}
        </>}
      />

      <ImportStepper actual={pasoDeStage(stage)} onIr={irAPaso} />

      {/* Importaciones previas y depósitos pendientes (#498). */}
      {falloImport && <QueryError what="tus importaciones y precios pendientes" error={falloImport.error} onRetry={falloImport.retry}
        className="rounded-xl border border-border" />}

      {stage === 'upload' && aviso && (
        <AvisoWallets variante={aviso} onDismiss={markSetupSeen} />
      )}

      {stage === 'upload' && hasPendingDeposits && (
        <PendingDepositsPanel deposits={pendingDeposits} />
      )}

      {stage === 'upload' && rendimientosSinPrecio.length > 0 && (
        <RendimientosSinPrecioPanel rendimientos={rendimientosSinPrecio} />
      )}

      {stage === 'upload' && (
        <UploadZone
          dragOver={dragOver}
          loading={loading}
          error={error}
          fileRef={fileRef}
          onDragOver={setDragOver}
          onFiles={fs => { void handleFiles(fs) }}
          seleccion={seleccion}
          onQuitar={id => setSeleccion(prev => prev.filter(s => s.id !== id))}
          onAnalizar={() => { void analizar(seleccion) }}
        />
      )}

      {stage === 'preview' && preview && (
        <PreviewStage
          preview={preview}
          showTxTable={showTxTable}
          setShowTxTable={setShowTxTable}
          txPage={txPage}
          setTxPage={setTxPage}
          txPageSize={TX_PAGE_SIZE}
          resolvedOps={resolvedOps}
          withdrawalDestinations={withdrawalDestinations}
          depositCosts={depositCosts}
          onWithdrawalDestination={(asset, walletId) =>
            setWithdrawalDestinations(prev => ({ ...prev, [asset]: walletId }))
          }
          onDepositCost={(txKey, price) =>
            setDepositCosts(prev => ({ ...prev, [txKey]: price }))
          }
          onIgnoreOp={(op) =>
            setResolvedOps(prev => ({ ...prev, [op]: { operationTypeId: 'IGNORED', fields: {} } }))
          }
          onCatalog={(op) => { setCatalogingOp(op); setStage('catalog') }}
          onConfirm={handleConfirm}
          error={error}
          onReset={pedirReinicio}
          onVerHistorial={() => navigate('/history')}
          exchange={exchange}
          zonas={transacciones.flatMap((f, i) => exchangeDeArchivo(preview, i) === 'binance'
            ? [{ indice: i, nombre: f.file.name, desfase: f.desfase ?? 0, deteccion: f.zona }] : [])}
          comprobandoZona={comprobandoZona}
          onCambiarZona={cambiarZona}
          onCambiarExchange={ex => leerComo(0, ex)}
          onLeerComo={leerComo}
          onQuitarArchivo={quitarArchivo}
          cambiando={loading}
          retiradasNombre={retiradasSel.length === 0 ? null : retiradasSel.length === 1 ? retiradasSel[0].file.name : `${retiradasSel.length} historiales`}
          onRetiradas={cambiarRetiradas}
          onGuardarExistentes={guardarExistentes}
        />
      )}

      {stage === 'catalog' && catalogingOp && (
        <div className={cardClasses('none', 'overflow-hidden')}>
          <OperationWizard
            unknownOperation={
              preview?.unknownOperationSamples?.[catalogingOp] ?? {
                originalLabel: catalogingOp,
                timestamp: new Date().toISOString(),
                asset: '',
                amount: 0,
              }
            }
            onComplete={(result) => {
              setResolvedOps(prev => ({ ...prev, [catalogingOp]: result }))
              setCatalogingOp(null)
              setStage('preview')
            }}
            onCancel={() => { setCatalogingOp(null); setStage('preview') }}
          />
        </div>
      )}

      {(stage === 'progress' || stage === 'done') && (
        <ProgressStage
          log={progressLog}
          done={stage === 'done'}
          inicio={inicioImport}
          onGoToDashboard={() => navigate('/')}
          onReset={handleReset}
          onVerHistorial={id => navigate(`/history?import=${encodeURIComponent(id)}`)}
          onIrFiscal={year => navigate(year ? `/fiscal?anio=${year}` : '/fiscal')}
        />
      )}

      {stage === 'upload' && importsQ.isSuccess && (
        <ImportsList imports={imports} onDelete={handleDelete} />
      )}

      {stage === 'upload' && <AdvancedSection />}

      {/* Salir a medias (#497): diálogo común en lugar de window.confirm. */}
      {avisoSalida.destino && (stage === 'progress' ? (
        <ConfirmDialog title="¿Salir de la importación?"
          message="La importación sigue en curso. Si sales ahora no verás el resultado, aunque el servidor la terminará igualmente."
          confirmLabel="Salir sin ver el resultado" cancelLabel="Seguir aquí"
          onConfirm={avisoSalida.salir} onCancel={avisoSalida.quedarse} />
      ) : (
        <ConfirmDialog title="¿Salir de la revisión?"
          message="Tienes decisiones sin importar. Se conservan en esta pestaña mientras no la cierres: al volver y subir el mismo archivo las encontrarás. El archivo sí hay que subirlo otra vez."
          confirmLabel="Salir de la revisión" cancelLabel="Seguir aquí"
          onConfirm={avisoSalida.salir} onCancel={avisoSalida.quedarse} />
      ))}

      {confirmandoReinicio && (
        <ConfirmDialog title="¿Empezar de nuevo?" danger
          message="Se descartan el archivo y las decisiones que ya has tomado en la revisión (tipos catalogados o ignorados, destinos de retiradas y costes de depósitos)."
          confirmLabel="Descartar y empezar de nuevo" cancelLabel="Seguir revisando"
          onConfirm={handleReset} onCancel={() => setConfirmandoReinicio(false)} />
      )}
    </div>
  )
}
