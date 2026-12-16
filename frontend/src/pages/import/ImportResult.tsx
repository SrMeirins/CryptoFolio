import { ArrowRight, CalendarRange, CheckCircle2, ChevronDown, History, Landmark, Upload } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { ProgressEvent, ResumenImportacion } from './types'
import { ImportLogPanel } from './ImportLogPanel'
import { DescargarRegistro } from './DescargarRegistro'
import { buttonClasses, cardClasses, Notice } from '../../components/ui'
import { pnlColor, formatEurSigned } from '../../utils/format'
import { formatFiscalDate } from '../../utils/fiscalTable'
import { formatoDuracion } from './progreso'
import { ExchangeBadge } from './ExchangeBadge'
import { usePreparacionHistoricos } from '../../hooks/usePreparacionHistoricos'
import { porcentajePreparacion } from '../../utils/preparacion'

const signed = formatEurSigned
const fmt = new Intl.NumberFormat('es-ES')

// Resultado de la importación (#324): cifras, impacto fiscal por ejercicio,
// avisos en lenguaje claro con dónde resolverlos y acciones siguientes.
export function ImportResult({ resumen, duracion, log, onGoToDashboard, onReset, onVerHistorial, onIrFiscal }: {
  resumen: ResumenImportacion | undefined
  duracion: number
  log: ProgressEvent[]
  onGoToDashboard: () => void
  onReset: () => void
  onVerHistorial: (importId: string) => void
  onIrFiscal: (year?: number) => void
}) {
  const [verLog, setVerLog] = useState(false)
  // El dashboard necesita los cierres históricos: se preparan en segundo plano (#334).
  const preparacion = usePreparacionHistoricos()
  const prog = preparacion.datos?.progreso
  const avisos = resumen?.avisos ?? []
  const sinImportar = resumen?.catalogadasSinImportar ?? []
  const sinPrecio = resumen?.precios.sinPrecio ?? []
  const faltanPrecios = resumen ? resumen.precios.necesarios - resumen.precios.obtenidos : 0
  // Lote (#326): una importación por archivo, cada una con su enlace al Historial.
  const porArchivo = resumen?.archivos && resumen.archivos.length > 1 ? resumen.archivos : null
  // Filas de importaciones anteriores que ahora tienen su fila original (#374).
  const completadas = (resumen?.archivos ?? []).reduce((s, a) => s + (a.originales_completadas ?? 0), 0)

  return (
    <div className="space-y-4">
      <div className={cardClasses('md', 'space-y-5')}>
        <div className="flex items-start gap-3">
          <CheckCircle2 size={28} className="text-positive shrink-0" aria-hidden="true" />
          <div>
            <h2 className="text-lg font-semibold text-fg" role="status">Importación completada</h2>
            <p className="text-sm text-fg-subtle">
              {porArchivo ? <>{porArchivo.length} archivos · </> : resumen ? <>{resumen.archivo} · </> : null}en {formatoDuracion(duracion)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap rounded-xl border border-border px-3 py-2 text-sm" role="status" aria-live="polite">
          {preparacion.listo ? (
            <span className="text-positive">Dashboard listo: históricos completos.</span>
          ) : (
            <>
              <span className="text-fg-muted">Preparando el dashboard: precios de cierre{prog && prog.total > 0 ? ` ${prog.listos} de ${prog.total} activos` : '…'}</span>
              <span className="flex-1 min-w-24 h-1.5 rounded-full bg-background-tertiary overflow-hidden" aria-hidden="true">
                <span className="block h-full rounded-full bg-brand-solid transition-all duration-500" style={{ width: `${porcentajePreparacion(prog, 5)}%` }} />
              </span>
            </>
          )}
        </div>

        {resumen ? (
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-background-tertiary rounded-xl p-3">
              <dt className="text-sm text-fg-muted">Operaciones nuevas</dt>
              <dd className="text-2xl font-bold mono text-positive">{fmt.format(resumen.nuevas)}</dd>
            </div>
            <div className="bg-background-tertiary rounded-xl p-3">
              <dt className="text-sm text-fg-muted">Repetidas (ya importadas)</dt>
              <dd className="text-2xl font-bold mono text-fg-muted">{fmt.format(resumen.duplicadas)}</dd>
            </div>
            <div className="bg-background-tertiary rounded-xl p-3">
              <dt className="text-sm text-fg-muted">Precios históricos</dt>
              <dd className="text-2xl font-bold mono text-fg">
                {resumen.precios.necesarios === 0 ? 'Ya descargados' : `${fmt.format(resumen.precios.obtenidos)} de ${fmt.format(resumen.precios.necesarios)}`}
              </dd>
            </div>
          </dl>
        ) : null}
        {resumen && completadas > 0 && (
          <p className="text-sm text-fg-muted">
            {fmt.format(completadas)} {completadas === 1 ? 'fila' : 'filas'} de importaciones anteriores ya {completadas === 1 ? 'tiene' : 'tienen'} su fila original: el detalle de cada transacción las muestra.
          </p>
        )}
        {resumen ? null : (
          <p className="text-sm text-fg-muted">La importación terminó, pero no llegó el resumen (se perdió la conexión). Revisa el Historial para ver lo importado.</p>
        )}

        {porArchivo && (
          <section aria-labelledby="archivos-titulo" className="space-y-2">
            <h3 id="archivos-titulo" className="text-sm font-semibold text-fg">Por archivo</h3>
            <ul className="space-y-1.5">
              {porArchivo.map(a => (
                <li key={a.importId} className="flex items-center gap-3 flex-wrap rounded-xl border border-border px-3 py-2 text-sm">
                  <ExchangeBadge exchange={a.exchange} size={18} />
                  <span className="min-w-0 flex-1 truncate text-fg">{a.archivo}</span>
                  <span className="text-sm text-fg-subtle mono">{fmt.format(a.nuevas)} nueva{a.nuevas !== 1 ? 's' : ''} · {fmt.format(a.duplicadas)} repetida{a.duplicadas !== 1 ? 's' : ''}
                    {!!a.editadas_respetadas && <> · {fmt.format(a.editadas_respetadas)} editada{a.editadas_respetadas !== 1 ? 's' : ''} a mano sin tocar</>}
                    {!!a.originales_completadas && <> · {fmt.format(a.originales_completadas)} fila{a.originales_completadas !== 1 ? 's' : ''} original{a.originales_completadas !== 1 ? 'es' : ''} completada{a.originales_completadas !== 1 ? 's' : ''}</>}</span>
                  {a.nuevas > 0 && (
                    <button type="button" onClick={() => onVerHistorial(a.importId)} className="text-sm text-brand hover:underline">Ver en Historial</button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Impacto fiscal por ejercicio */}
        {resumen && (
          <section aria-labelledby="impacto-titulo" className="space-y-2">
            <h3 id="impacto-titulo" className="flex items-center gap-1.5 text-sm font-semibold text-fg">
              <Landmark size={15} aria-hidden="true" /> Impacto en tu fiscalidad
            </h3>
            {resumen.impacto.length === 0 ? (
              <p className="text-sm text-fg-muted">No cambia la ganancia o pérdida de ningún ejercicio.</p>
            ) : (
              <ul className="space-y-1.5">
                {resumen.impacto.map(i => (
                  <li key={i.year} className="flex items-center gap-3 flex-wrap rounded-xl border border-border px-3 py-2 text-sm">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-fg"><CalendarRange size={13} className="text-fg-subtle" aria-hidden="true" />{i.year}</span>
                    <span className="text-sm text-fg-muted">de <span className="mono">{signed(i.antes)}</span> a <span className={`mono ${pnlColor(i.despues)}`}>{signed(i.despues)}</span></span>
                    <span className={`mono text-sm font-semibold ${pnlColor(i.despues - i.antes)}`}>({signed(i.despues - i.antes)})</span>
                    <span className="flex-1" />
                    <button type="button" onClick={() => onIrFiscal(i.year)} className="text-sm text-brand hover:underline">Ver {i.year} en Fiscal</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {/* Acciones */}
        <div className="flex items-center gap-2 flex-wrap pt-1">
          {resumen && resumen.nuevas > 0 && !porArchivo && (
            <button type="button" onClick={() => onVerHistorial(resumen.importId)} className={buttonClasses('primary', 'md', 'flex gap-1.5')}>
              <History size={14} aria-hidden="true" /> Ver estas operaciones en Historial
            </button>
          )}
          <button type="button" onClick={() => onIrFiscal(resumen?.impacto[0]?.year)} className={buttonClasses('secondary', 'md', 'flex gap-1.5')}>
            <Landmark size={14} aria-hidden="true" /> Ir a Fiscal
          </button>
          <button type="button" onClick={onReset} className={buttonClasses('secondary', 'md', 'flex gap-1.5')}>
            <Upload size={14} aria-hidden="true" /> Importar otro archivo
          </button>
          <button type="button" onClick={onGoToDashboard} className={buttonClasses('ghost', 'md', 'flex gap-1.5')}>
            Ver Dashboard <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Avisos */}
      {(avisos.length > 0 || faltanPrecios > 0 || sinImportar.length > 0) && (
        <Notice tipo="aviso" title="Conviene revisar" titleAs="h3">
          <ul className="space-y-2 mt-1">
            {avisos.map((a, i) => (
              <li key={i} className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3 text-sm">
                <span className="flex-1">{a.mensaje}{a.veces > 1 && <span className="text-fg-subtle"> ({a.veces} veces)</span>}</span>
                {a.activo && <Link to={`/history?buscar=${encodeURIComponent(a.activo)}`} className="text-brand-ink hover:underline shrink-0">Ver {a.activo} en Historial</Link>}
              </li>
            ))}
            {sinImportar.map((a, i) => (
              <li key={`sin-${i}`} className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3 text-sm">
                <span className="flex-1">
                  {a.mensaje}
                  {a.ejemplos.length > 0 && <> {a.ejemplos.map(e => `${e.activo} ${e.importe} (${formatFiscalDate(e.fecha)})`).join(', ')}{a.filas > a.ejemplos.length ? '…' : ''}.</>}
                </span>
                <Link to="/history" className="text-brand-ink hover:underline shrink-0">Ir a Historial</Link>
              </li>
            ))}
            {faltanPrecios > 0 && (
              <li className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3 text-sm">
                <span className="flex-1">
                  {faltanPrecios === 1 ? 'No se encontró 1 precio histórico' : `No se encontraron ${fmt.format(faltanPrecios)} precios históricos`}
                  {sinPrecio.length > 0 && <>: {sinPrecio.slice(0, 6).map(p => `${p.activo} (${formatFiscalDate(p.fecha)})`).join(', ')}{faltanPrecios > 6 ? '…' : ''}</>}.
                  {' '}Esas operaciones se valoran sin precio hasta que lo haya.
                </span>
                <Link to="/settings?tab=assets" className="text-brand-ink hover:underline shrink-0">Fuente de precios en Ajustes</Link>
              </li>
            )}
          </ul>
        </Notice>
      )}

      <div>
        <button type="button" onClick={() => setVerLog(v => !v)} aria-expanded={verLog}
          className="text-sm text-fg-subtle hover:text-fg flex items-center gap-1.5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand/60 rounded">
          <ChevronDown size={12} className={`transition-transform ${verLog ? 'rotate-180' : ''}`} aria-hidden="true" />
          {verLog ? 'Ocultar detalles técnicos' : 'Ver detalles técnicos'}
        </button>
        {verLog && <div className="mt-2 space-y-2"><ImportLogPanel log={log} done /><DescargarRegistro log={log} duracionMs={duracion} /></div>}
      </div>
    </div>
  )
}
