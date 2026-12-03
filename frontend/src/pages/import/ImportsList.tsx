import { useRef, useState } from 'react'
import { AlertTriangle, ChevronDown, Clock, FileClock, Loader2, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { ImportRecord } from '../../api/portfolio'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { Badge, buttonClasses, cardClasses, Tooltip } from '../../components/ui'
import { useToast } from '../../hooks/useToast'
import { formatNumber } from '../../utils/format'
import { CorregirZonaDialog } from './CorregirZonaDialog'
import { ExchangeBadge } from './ExchangeBadge'
import { etiquetaDesfase } from './zonaHoraria'
import {
  avisoDeshecho, desgloseImportacion, etiquetaDeshacer, fechaCorta, mensajeDeshacer, nombreExchange,
  periodoDatos, resumenHistorial, resumenImportacion, textoRepetidas,
} from './historialVista'

// Cifra de una fila: número destacado y su nombre al lado, legible sin cabecera de columnas.
function Cifra({ n, texto, tenue = false }: { n: number; texto: string; tenue?: boolean }) {
  return (
    <span className={tenue ? 'text-fg-muted' : 'text-fg'}>
      <span className={`mono font-semibold ${tenue ? '' : 'text-fg'}`}>{formatNumber(n, 0)}</span> {texto}
    </span>
  )
}

function Fila({ imp, abierta, borrando, onAlternar, onZona, onDeshacer }: {
  imp: ImportRecord
  abierta: boolean
  borrando: boolean
  onAlternar: () => void
  onZona: () => void
  onDeshacer: () => void
}) {
  const resumen = resumenImportacion(imp)
  const esRetiradas = imp.tipo === 'retiradas'
  const detalle = `importacion-${imp.id}`
  const periodo = periodoDatos(imp)
  const desglose = desgloseImportacion(imp)
  const repetidas = textoRepetidas(imp)
  const conAvisos = resumen.avisos.length > 0
  const exchange = nombreExchange(imp.exchange)
  const origen = [exchange, esRetiradas ? 'historial de retiradas' : null, `importado el ${fechaCorta(imp.imported_at)}`].filter(Boolean).join(' · ')

  return (
    <li className={`transition-opacity ${borrando ? 'opacity-40 pointer-events-none' : ''}`}>
      <button type="button" onClick={onAlternar} aria-expanded={abierta} aria-controls={detalle}
        className="w-full flex items-start gap-3 px-4 py-3.5 text-left text-sm hover:bg-overlay/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/60">
        <span className="mt-0.5 size-6 shrink-0"><ExchangeBadge exchange={imp.exchange ?? ''} size={24} /></span>
        <span className="flex-1 min-w-0 space-y-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
            <span className="font-medium text-fg break-all">{imp.filename}</span><span className="sr-only">, </span>
            {conAvisos && (
              <Badge tone="warning" size="md" className="shrink-0 gap-1">
                <AlertTriangle size={13} aria-hidden="true" /> Sin operaciones<span className="sr-only">, </span>
              </Badge>
            )}
          </span>
          <span className="block text-fg-muted">
            {origen}<span className="sr-only">, </span>
          </span>
          <span className="flex flex-wrap gap-x-4 gap-y-0.5">
            {esRetiradas
              ? <Cifra n={imp.row_count} texto={imp.row_count === 1 ? 'retiro completado' : 'retiros completados'} />
              : <>
                  <Cifra n={resumen.nuevas} texto={resumen.nuevas === 1 ? 'nueva' : 'nuevas'} /><span className="sr-only">, </span>
                  <Cifra n={resumen.repetidas} texto={resumen.repetidas === 1 ? 'repetida' : 'repetidas'} tenue />
                </>}
          </span>
        </span>
        <ChevronDown size={18} className={`mt-0.5 shrink-0 text-fg-muted transition-transform ${abierta ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {abierta && (
        <div id={detalle} className="pl-[3.25rem] pr-4 pb-4 space-y-3 text-sm text-fg-muted">
          {resumen.avisos.length > 0 && (
            <ul aria-label={`Avisos de ${imp.filename}`} className="space-y-1">
              {resumen.avisos.map(a => (
                <li key={a} className="flex items-start gap-2 text-warning-ink">
                  <AlertTriangle size={16} className="shrink-0 mt-0.5" aria-hidden="true" /> {a}
                </li>
              ))}
            </ul>
          )}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            {esRetiradas ? (
              <>
                <dt>Qué aporta</dt>
                <dd className="text-fg">Dirección, red y hash de tus retiros{exchange && ` de ${exchange}`}. No crea operaciones.</dd>
              </>
            ) : (
              <>
                {periodo && <><dt>Periodo de los datos</dt><dd className="text-fg">{periodo}</dd></>}
                <dt>Operaciones</dt><dd className="text-fg">{desglose ?? 'Ninguna vigente'}</dd>
                {imp.exchange === 'binance' && <><dt>Hora del archivo</dt><dd className="text-fg">{etiquetaDesfase(imp.desfase_horas ?? 0)}</dd></>}
              </>
            )}
          </dl>
          {repetidas && <p>{repetidas}</p>}
          <div className="flex items-center gap-2 flex-wrap pt-1">
            {!esRetiradas && resumen.nuevas > 0 && (
              <Link to={`/history?import=${encodeURIComponent(imp.id)}`} className={buttonClasses('secondary', 'md')}>Ver operaciones</Link>
            )}
            {imp.exchange === 'binance' && !esRetiradas && (
              <button type="button" onClick={onZona} className={buttonClasses('secondary', 'md')}
                aria-label={`Corregir la zona horaria de ${imp.filename}`}>
                <Clock size={14} aria-hidden="true" /> Corregir zona horaria
              </button>
            )}
            <button type="button" onClick={onDeshacer} disabled={borrando} aria-busy={borrando || undefined}
              className={buttonClasses('ghost', 'md', 'sm:ml-auto text-negative-ink hover:text-negative-ink')}
              aria-label={borrando ? 'Deshaciendo la importación' : `Deshacer importación de ${imp.filename}`}>
              {borrando ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />} Deshacer importación
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

// Historial de importaciones (#549): cada archivo dice de un vistazo qué trajo,
// cuándo, de qué exchange y si pide atención; el detalle trae el desglose y las acciones.
export function ImportsList({ imports, onDelete }: {
  imports: ImportRecord[]
  onDelete: (id: string) => Promise<void>
}) {
  const toast = useToast()
  // Tras deshacer, la fila desaparece: el foco pasa al título del historial.
  const tituloRef = useRef<HTMLHeadingElement>(null)
  const [confirmId, setConfirmId]   = useState<string | null>(null)
  const [abierto, setAbierto]       = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  // Corrección de la zona horaria de un CSV de Binance (#599).
  const [zonaId, setZonaId] = useState<string | null>(null)
  const zonaImport = imports.find(i => i.id === zonaId)
  const confirmImport = imports.find(i => i.id === confirmId)

  // Tras deshacer, aviso con lo borrado; si falla, qué pasó y qué hacer (#497).
  async function handleConfirmDelete(imp: ImportRecord) {
    setDeletingId(imp.id)
    setConfirmId(null)
    try {
      await onDelete(imp.id)
      const aviso = avisoDeshecho(imp)
      toast.success(aviso.titulo, aviso.texto)
      tituloRef.current?.focus()
    } catch (e) {
      toast.fail('No se pudo deshacer la importación', e)
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <section aria-labelledby="historial-titulo" className="space-y-3">
      <div>
        <div className="flex items-center gap-2">
          <h2 id="historial-titulo" ref={tituloRef} tabIndex={-1} className="text-base font-medium text-fg focus:outline-hidden">Historial de importaciones</h2>
          <Tooltip label="Qué significa cada cifra">
            Nuevas son las operaciones que el archivo creó y siguen en tu historial. Repetidas son las filas que no crearon operación: ya estaban en otra importación o no son operaciones.
          </Tooltip>
        </div>
        {imports.length > 0 && <p className="text-sm text-fg-muted mt-0.5">{resumenHistorial(imports)}</p>}
      </div>

      {imports.length === 0 ? (
        <div className={cardClasses('md', 'flex items-start gap-3')}>
          <FileClock size={22} className="shrink-0 text-fg-subtle mt-0.5" aria-hidden="true" />
          <div className="space-y-1 text-sm">
            <p className="font-medium text-fg">Aún no has importado ningún archivo</p>
            <p className="text-fg-muted">Cuando importes un CSV aparecerá aquí, con lo que trajo y la opción de deshacerlo.</p>
          </div>
        </div>
      ) : (
        <ul aria-label="Archivos importados" className={cardClasses('none', 'divide-y divide-border overflow-hidden')}>
          {imports.map(imp => (
            <Fila key={imp.id} imp={imp} abierta={abierto === imp.id} borrando={deletingId === imp.id}
              onAlternar={() => setAbierto(abierto === imp.id ? null : imp.id)}
              onZona={() => setZonaId(imp.id)} onDeshacer={() => setConfirmId(imp.id)} />
          ))}
        </ul>
      )}

      {zonaImport && <CorregirZonaDialog imp={zonaImport} onClose={() => setZonaId(null)} />}

      {confirmImport && (
        <ConfirmDialog
          title="Deshacer importación"
          message={mensajeDeshacer(confirmImport)}
          confirmLabel={etiquetaDeshacer(confirmImport)}
          danger
          onConfirm={() => handleConfirmDelete(confirmImport)}
          onCancel={() => setConfirmId(null)}
        />
      )}
    </section>
  )
}
