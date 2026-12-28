import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, CalendarRange, Check, ChevronDown, Copy, AlertTriangle, RefreshCw, Undo2 } from 'lucide-react'
import { portfolioApi } from '../../api/portfolio'
import { Badge, buttonClasses, cardClasses, QueryError, Tooltip } from '../../components/ui'
import { formatNumber } from '../../utils/format'
import { formatFiscalDate } from '../../utils/fiscalTable'
import { ExchangeBadge } from './ExchangeBadge'
import { LeyendaMeses, RejillaMeses } from './RejillaMeses'
import { estadoExchange, mesesDeTramo, rejillaMeses, textoMesesPorImportar, type TipoEstado } from './rejillaCobertura'
import { fechasParaCopiar, rangoExportar, textoMeses, textoRangoMeses, textoRetiradas, textoUltimaImportacion } from './coberturaVista'
import type { CoberturaExchange, HuecoCobertura } from './types'

const NOMBRE = { binance: 'Binance', bitvavo: 'Bitvavo' } as const
const BOTON = buttonClasses('ghost', 'sm', 'text-sm text-brand-ink hover:underline')

const CHIP: Record<TipoEstado, { tone: 'positive' | 'warning' | 'info'; icon: typeof Check }> = {
  al_dia: { tone: 'positive', icon: Check },
  faltan: { tone: 'warning', icon: AlertTriangle },
  reimportar: { tone: 'info', icon: RefreshCw },
}

// Un hueco o el pendiente: qué exportar, copiar fechas y «No operé en ese periodo».
function Tramo({ c, h, tipo, onVerGuia }: { c: CoberturaExchange; h: HuecoCobertura; tipo: 'hueco' | 'pendiente'; onVerGuia: (ex: 'binance' | 'bitvavo') => void }) {
  const qc = useQueryClient()
  const [copiado, setCopiado] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const refrescar = () => Promise.all([qc.invalidateQueries({ queryKey: ['cobertura'] }), qc.invalidateQueries({ queryKey: ['notifications'] })])

  async function revisar() {
    setError(null)
    try { await portfolioApi.revisarCobertura({ exchange: c.exchange, tipo, desde: h.desde, hasta: h.hasta }); await refrescar() }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar') }
  }
  async function deshacer() {
    if (!h.revisionId) return
    setError(null)
    try { await portfolioApi.deshacerRevisionCobertura(h.revisionId); await refrescar() }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo deshacer') }
  }
  async function copiar() {
    try { await navigator.clipboard.writeText(fechasParaCopiar(h)); setCopiado(true); setTimeout(() => setCopiado(false), 1500) } catch { /* sin portapapeles */ }
  }

  const meses = h.revisionId ? [] : mesesDeTramo(c, h)
  const Icono = tipo === 'pendiente' ? CalendarClock : CalendarRange
  const titulo = tipo === 'pendiente'
    ? `Desde el ${formatFiscalDate(h.desde)} hasta hoy`
    : `Del ${formatFiscalDate(h.desde)} al ${formatFiscalDate(h.hasta)}`

  return (
    <li className="space-y-1.5">
      <p className="flex items-start gap-2 text-sm text-fg">
        <Icono size={15} className={`shrink-0 mt-0.5 ${h.revisionId ? 'text-fg-subtle' : 'text-warning'}`} aria-hidden="true" />
        <span>{titulo} <span className="text-fg-muted">({h.dias} días{meses.length > 0 ? `; ${textoRangoMeses(meses)}` : ''})</span></span>
      </p>
      {h.revisionId ? (
        <p className="pl-6 flex items-center gap-2 text-sm text-fg-muted">
          <Check size={13} aria-hidden="true" /> {tipo === 'pendiente' ? 'Marcado: no has operado desde entonces' : 'Revisado: no operaste'}
          <button type="button" onClick={() => { void deshacer() }} className={BOTON}><Undo2 size={13} aria-hidden="true" /> Deshacer</button>
        </p>
      ) : (
        <div className="pl-6 space-y-1.5">
          <p className="text-sm text-fg-muted">Exporta {NOMBRE[c.exchange]} {rangoExportar(h)}.</p>
          <div className="flex items-center gap-1 flex-wrap -ml-2">
            <button type="button" onClick={() => { void copiar() }} className={BOTON}>{copiado ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}{copiado ? 'Fechas copiadas' : 'Copiar fechas'}</button>
            <button type="button" onClick={() => onVerGuia(c.exchange)} className={BOTON}>Cómo exportar</button>
            <button type="button" onClick={() => { void revisar() }} className={BOTON}>{tipo === 'pendiente' ? 'No he operado desde entonces' : 'No operé en ese periodo'}</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="pl-6 text-sm text-negative">{error}</p>}
    </li>
  )
}

function Exchange({ c, onVerGuia }: { c: CoberturaExchange; onVerGuia: (ex: 'binance' | 'bitvavo') => void }) {
  const [abierto, setAbierto] = useState(false)
  const estado = estadoExchange(c)
  const { tone, icon: Icono } = CHIP[estado.tipo]
  const total = c.tramos.reduce((s, t) => s + t.transacciones, 0)
  const items = [...c.huecos.map(h => ({ h, tipo: 'hueco' as const })), ...(c.pendiente ? [{ h: c.pendiente, tipo: 'pendiente' as const }] : [])]
  const retiradas = textoRetiradas(c.retiradas)
  const retiradasPendientes = retiradas !== null && !retiradas.ok
  const ultima = textoUltimaImportacion(c.ultimaImportacion)
  const cuentas = c.cuentas ?? []
  const id = `cobertura-detalle-${c.exchange}`
  const hayDetalle = items.length > 0 || cuentas.length > 0 || retiradas !== null

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <ExchangeBadge exchange={c.exchange} size={22} />
        <h3 className="text-base font-medium text-fg">{NOMBRE[c.exchange]}</h3>
        <Badge tone={tone} size="md" className="ml-auto gap-1.5"><Icono size={13} aria-hidden="true" />{estado.texto}</Badge>
      </div>
      <p className="text-sm text-fg-muted">{ultima ?? 'Sin importaciones'} · {formatNumber(total, 0)} operaciones</p>
      <RejillaMeses filas={rejillaMeses(c)} etiqueta={`Cobertura de ${NOMBRE[c.exchange]} por mes`} />
      {hayDetalle && (
        <div>
          <button type="button" onClick={() => setAbierto(o => !o)} aria-expanded={abierto} aria-controls={id}
            className={buttonClasses('ghost', 'sm', 'text-sm -ml-2')}>
            {estado.mesesFalta > 0 ? `Qué falta (${textoMesesPorImportar(estado.mesesFalta)})` : retiradasPendientes ? 'Qué falta' : 'Ver detalle'}
            <ChevronDown size={14} className={`transition-transform ${abierto ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {abierto && (
            <div id={id} className="mt-2 space-y-4">
              {retiradas && (
                <p className="flex items-start gap-2 text-sm text-fg-muted">
                  {retiradas.ok
                    ? <Check size={15} className="shrink-0 mt-0.5 text-positive" aria-hidden="true" />
                    : <AlertTriangle size={15} className="shrink-0 mt-0.5 text-warning" aria-hidden="true" />}
                  {retiradas.texto}
                </p>
              )}
              {items.length > 0 && <ul className="space-y-3">{items.map(({ h, tipo }) => <Tramo key={`${tipo}-${h.desde}`} c={c} h={h} tipo={tipo} onVerGuia={onVerGuia} />)}</ul>}
              {cuentas.length > 0 && (
                <ul aria-label={`Cuentas de ${NOMBRE[c.exchange]}`} className="space-y-1 text-sm text-fg-muted">
                  {cuentas.map(cu => (
                    <li key={cu.cuenta}><span className="font-medium text-fg">Cuenta {cu.cuenta}</span>: {formatNumber(cu.transacciones, 0)} operaciones, {textoMeses(cu.meses)}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// Panel «Estado de tus importaciones» (#328, #549): por exchange, un estado
// resumido y la rejilla de meses; huecos, retiradas y cuentas, en el detalle.
export function CoberturaPanel({ onVerGuia }: { onVerGuia: (ex: 'binance' | 'bitvavo') => void }) {
  const coberturaQ = useQuery({ queryKey: ['cobertura'], queryFn: portfolioApi.getCobertura })
  const { data = [] } = coberturaQ
  if (coberturaQ.isError) return <QueryError what="la cobertura de tus importaciones" error={coberturaQ.error} onRetry={() => void coberturaQ.refetch()} className="rounded-xl border border-border" />
  if (data.length === 0) return null
  const faltas = data.some(c => rejillaMeses(c).some(f => f.celdas.some(x => x.estado === 'falta')))
  return (
    <section aria-labelledby="cobertura-titulo" className={cardClasses('md', 'space-y-5')}>
      <div className="flex items-center gap-2">
        <h2 id="cobertura-titulo" className="text-base font-medium text-fg">Estado de tus importaciones</h2>
        <Tooltip label="Cómo leer el estado">
          Cada casilla es un mes, desde tu primera transacción hasta hoy. Si no operaste en un mes dentro de lo importado, queda como «sin operaciones»; si te falta importar un tramo, sale a rayas.
        </Tooltip>
      </div>
      {data.map((c, i) => (
        <div key={c.exchange} className={i > 0 ? 'border-t border-border pt-5' : ''}><Exchange c={c} onVerGuia={onVerGuia} /></div>
      ))}
      <LeyendaMeses estados={faltas ? ['actividad', 'cubierto', 'falta'] : ['actividad', 'cubierto']} />
    </section>
  )
}
