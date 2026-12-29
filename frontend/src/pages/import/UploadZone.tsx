import { useState } from 'react'
import { Upload, RefreshCw, AlertCircle } from 'lucide-react'
import { validateFile } from './wizard'
import { CoberturaPanel } from './CoberturaPanel'
import { ArchivosSeleccion } from './ArchivosSeleccion'
import { ExchangeBadge } from './ExchangeBadge'
import type { ArchivoSel } from './lote'
import { GuiaExportacion } from './GuiaExportacion'
import type { ExchangeGuia } from './guiaDatos'

type ExchangeId = ExchangeGuia

// Paso Subir (#318): zona de arrastre con detección automática del exchange,
// guía de exportación plegable y hasta dónde llega lo ya importado.
export function UploadZone({ dragOver, loading, error, fileRef, onDragOver, onFiles, seleccion, onQuitar, onAnalizar }: {
  dragOver: boolean
  loading: boolean
  error: string | null
  fileRef: React.RefObject<HTMLInputElement>
  onDragOver: (v: boolean) => void
  /** Archivos soltados o elegidos: historiales de transacciones y de retiradas (#320, #326). */
  onFiles: (files: File[]) => void
  /** Archivos ya elegidos, a la espera de analizarlos (#326). */
  seleccion: ArchivoSel[]
  onQuitar: (id: string) => void
  onAnalizar: () => void
}) {
  const [validationError, setValidationError] = useState<string | null>(null)
  const [guia, setGuia] = useState<ExchangeId | null>(null)

  function handleFiles(list: FileList | null | undefined) {
    const files = [...(list ?? [])]
    if (files.length === 0) return
    const err = files.map(validateFile).find(Boolean) ?? null
    setValidationError(err)
    if (!err) onFiles(files)
  }
  // «Ver guía» desde la cobertura: abre la guía en la pestaña de ese exchange.
  function verGuia(ex: ExchangeId) {
    setGuia(ex)
    requestAnimationFrame(() => document.getElementById('guia-exportar')?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
  }
  function openPicker() {
    if (!loading) fileRef.current?.click()
  }

  return (
    <div className="space-y-4">
      <div
        role="button"
        tabIndex={loading ? -1 : 0}
        aria-label="Elegir o arrastrar uno o varios CSV de Binance o Bitvavo"
        aria-busy={loading}
        className={`relative overflow-hidden border-2 border-dashed rounded-2xl px-6 py-10 text-center transition-all cursor-pointer focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 focus-visible:ring-offset-background
          ${dragOver ? 'border-brand bg-brand/8 scale-[1.01] motion-reduce:scale-100' : 'border-border-control hover:border-fg-subtle hover:bg-overlay/2'}
          ${loading ? 'opacity-60 pointer-events-none' : ''}`}
        onClick={openPicker}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPicker() } }}
        onDragOver={e => { e.preventDefault(); onDragOver(true) }}
        onDragLeave={() => onDragOver(false)}
        onDrop={e => {
          e.preventDefault()
          onDragOver(false)
          handleFiles(e.dataTransfer.files)
        }}
      >
        {loading ? (
          <div className="flex flex-col items-center gap-3" role="status">
            <RefreshCw size={32} className="text-brand animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <p className="text-fg-muted text-sm">Analizando…</p>
          </div>
        ) : (
          <>
            <span className={`mx-auto mb-4 grid place-items-center size-14 rounded-2xl transition-colors ${dragOver ? 'bg-brand text-white' : 'bg-brand/10 text-brand-ink'}`} aria-hidden="true">
              <Upload size={26} />
            </span>
            <p className="text-fg font-semibold text-lg">{dragOver ? 'Suelta los archivos' : seleccion.length > 0 ? 'Arrastra más archivos aquí' : 'Arrastra tus CSV aquí'}</p>
            <p className="text-fg-muted text-sm mt-1">o haz clic para elegirlos</p>
            <div className="flex items-center justify-center gap-x-4 gap-y-1 mt-4 text-sm text-fg-muted flex-wrap">
              <span className="inline-flex items-center gap-1.5"><ExchangeBadge exchange="binance" /> Binance</span>
              <span className="inline-flex items-center gap-1.5"><ExchangeBadge exchange="bitvavo" /> Bitvavo</span>
              <span>CSV, máximo 10 MB</span>
            </div>
          </>
        )}
        <input ref={fileRef} type="file" accept=".csv" multiple className="hidden" tabIndex={-1}
          onChange={e => handleFiles(e.target.files)} />
      </div>

      {seleccion.length > 0 && (
        <ArchivosSeleccion seleccion={seleccion} loading={loading} onQuitar={onQuitar} onAnadir={openPicker} onAnalizar={onAnalizar} />
      )}

      {(validationError || error) && (
        <p role="alert" className="flex items-start gap-2 p-4 bg-negative/10 border border-negative/20 rounded-xl text-sm text-negative">
          <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
          {validationError ?? error}
        </p>
      )}

      {/* Cobertura por exchange: tramos, huecos y lo pendiente hasta hoy (#328) */}
      <CoberturaPanel onVerGuia={verGuia} />

      <GuiaExportacion abierta={guia} onCambiar={setGuia} />
    </div>
  )
}
