import { useState } from 'react'
import { AlertTriangle, ChevronDown, Clock, Loader2, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { ImportRecord } from '../../api/portfolio'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { buttonClasses, cardClasses, Tooltip } from '../../components/ui'
import { CorregirZonaDialog } from './CorregirZonaDialog'
import { etiquetaDesfase } from './zonaHoraria'
import { etiquetaDeshacer, mensajeDeshacer, resumenImportacion } from './historialVista'

export function ImportsList({ imports, onDelete }: {
  imports: ImportRecord[]
  onDelete: (id: string) => Promise<void>
}) {
  const [confirmId, setConfirmId]   = useState<string | null>(null)
  const [abierto, setAbierto]       = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  // Corrección de la zona horaria de un CSV de Binance (#599).
  const [zonaId, setZonaId] = useState<string | null>(null)
  const zonaImport = imports.find(i => i.id === zonaId)
  const totalTx = imports.reduce((s, i) => s + parseInt(i.transaction_count), 0)
  const confirmImport = imports.find(i => i.id === confirmId)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Si el borrado falla, se informa y se quita el indicador de carga (#316).
  async function handleConfirmDelete(id: string) {
    setDeletingId(id)
    setConfirmId(null)
    setDeleteError(null)
    try {
      await onDelete(id)
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'No se pudo deshacer la importación')
    } finally {
      setDeletingId(null)
    }
  }

  const fmtFecha = (iso: string) => new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })

  return (
    <section aria-labelledby="historial-titulo" className="space-y-3">
      <div className="flex items-center gap-2">
        <h2 id="historial-titulo" className="text-base font-medium text-fg">Historial de importaciones</h2>
        <Tooltip label="Qué significa cada cifra">
          Nuevas son las operaciones que el archivo creó y siguen en tu historial. Repetidas son las filas que no crearon operación: ya estaban en otra importación o no son operaciones.
        </Tooltip>
        <span className="ml-auto text-sm text-fg-muted">{imports.length} {imports.length === 1 ? 'archivo' : 'archivos'} · {totalTx} operaciones</span>
      </div>
      {deleteError && <p role="alert" className="text-sm text-negative">{deleteError}</p>}

      <ul className={cardClasses('none', 'divide-y divide-border overflow-hidden')}>
        <li aria-hidden="true" className="hidden sm:grid grid-cols-[7rem_1fr_5rem_5.5rem_2rem] gap-3 px-4 py-2 text-xs font-medium text-fg-muted">
          <span>Fecha</span><span>Fichero</span><span className="text-right">Nuevas</span><span className="text-right">Repetidas</span><span />
        </li>
        {imports.map(imp => {
          const resumen = resumenImportacion(imp)
          const esRetiradas = imp.tipo === 'retiradas'
          const isDeleting = deletingId === imp.id
          const abiertaFila = abierto === imp.id
          const detalle = `importacion-${imp.id}`
          const dateFrom = imp.date_from ? fmtFecha(imp.date_from) : null
          const dateTo = imp.date_to ? fmtFecha(imp.date_to) : null
          const desglose = [
            [parseInt(imp.buy_count), 'compras'], [parseInt(imp.sell_count), 'ventas'],
            [parseInt(imp.withdraw_count), 'retiros'], [parseInt(imp.deposit_count), 'depósitos'],
          ].filter(([n]) => (n as number) > 0).map(([n, t]) => `${n} ${t}`)

          return (
            <li key={imp.id} className={`transition-opacity ${isDeleting ? 'opacity-40 pointer-events-none' : ''}`}>
              <button type="button" onClick={() => setAbierto(abiertaFila ? null : imp.id)} aria-expanded={abiertaFila} aria-controls={detalle}
                aria-label={`${imp.filename}, importado el ${fmtFecha(imp.imported_at)}`}
                className="w-full grid grid-cols-[1fr_auto] sm:grid-cols-[7rem_1fr_5rem_5.5rem_2rem] items-center gap-x-3 gap-y-0.5 px-4 py-3 text-left text-sm hover:bg-overlay/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/60">
                <span className="hidden sm:block text-fg-muted">{fmtFecha(imp.imported_at)}</span>
                <span className="font-medium text-fg truncate flex items-center gap-2 min-w-0">
                  <span className="truncate">{imp.filename}</span>
                  {resumen.avisos.length > 0 && <AlertTriangle size={14} className="shrink-0 text-warning" aria-label="Con avisos" />}
                </span>
                <span className="hidden sm:block text-right mono">{esRetiradas ? '' : resumen.nuevas}</span>
                <span className="hidden sm:block text-right mono">{esRetiradas ? '' : resumen.repetidas}</span>
                <ChevronDown size={16} className={`text-fg-muted transition-transform justify-self-end ${abiertaFila ? 'rotate-180' : ''}`} aria-hidden="true" />
                <span className="sm:hidden col-span-2 text-fg-muted">
                  {fmtFecha(imp.imported_at)}{!esRetiradas && <> · {resumen.nuevas} nuevas · {resumen.repetidas} repetidas</>}
                </span>
              </button>

              {abiertaFila && (
                <div id={detalle} className="px-4 pb-4 space-y-3 text-sm text-fg-muted">
                  {esRetiradas
                    ? <p>Historial de retiradas, complementario: completa direcciones, red y hash de tus retiros ({imp.row_count} retiradas completadas).</p>
                    : <p>{desglose.join(', ') || 'Sin operaciones'}{dateFrom && dateTo && <> · del {dateFrom} al {dateTo}</>}</p>}
                  {imp.exchange === 'binance' && !esRetiradas && <p>Hora del archivo: {etiquetaDesfase(imp.desfase_horas ?? 0)}</p>}
                  {resumen.avisos.length > 0 && (
                    <ul aria-label={`Avisos de ${imp.filename}`} className="space-y-1">
                      {resumen.avisos.map(a => (
                        <li key={a} className="flex items-start gap-2 text-warning-ink">
                          <AlertTriangle size={15} className="shrink-0 mt-0.5" aria-hidden="true" /> {a}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex items-center gap-2 flex-wrap">
                    {!esRetiradas && (
                      <Link to={`/history?import=${encodeURIComponent(imp.id)}`} className={buttonClasses('secondary', 'md')}>Ver operaciones</Link>
                    )}
                    {imp.exchange === 'binance' && !esRetiradas && (
                      <button type="button" onClick={() => setZonaId(imp.id)} className={buttonClasses('secondary', 'md')}
                        aria-label={`Corregir la zona horaria de ${imp.filename}`}>
                        <Clock size={14} aria-hidden="true" /> Corregir zona horaria
                      </button>
                    )}
                    <button type="button" onClick={() => setConfirmId(imp.id)} disabled={isDeleting} aria-busy={isDeleting || undefined}
                      className={buttonClasses('ghost', 'md', 'sm:ml-auto text-negative-ink hover:text-negative-ink')}
                      aria-label={isDeleting ? 'Deshaciendo la importación' : `Deshacer la importación de ${imp.filename}`}>
                      {isDeleting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />} Deshacer importación
                    </button>
                  </div>
                </div>
              )}
            </li>
          )
        })}
      </ul>

      {zonaImport && <CorregirZonaDialog imp={zonaImport} onClose={() => setZonaId(null)} />}

      {confirmImport && (
        <ConfirmDialog
          title="Deshacer importación"
          message={mensajeDeshacer(confirmImport)}
          confirmLabel={etiquetaDeshacer(confirmImport)}
          danger
          onConfirm={() => handleConfirmDelete(confirmImport.id)}
          onCancel={() => setConfirmId(null)}
        />
      )}
    </section>
  )
}
