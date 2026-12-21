import { useMemo, useRef } from 'react'
import { ArrowDown, ChevronDown, Wallet } from 'lucide-react'
import type { TransactionDetail } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'
import { fmtDate } from '../helpers'
import { FATE_CHIP, FATE_LABEL } from './fate'
import { flowDestinations, flowSummary, lotAnchor, lotOrigin, type FlowDestination } from './fifoFlowModel'
import { destFate, flowSources, type FlowSource } from './flowLinks'
import { preciseEur, signedEur } from './fifoText'
import { FlowRibbons } from './FlowRibbons'
import type { RibbonLink } from './ribbons'

// Diagrama de flujo FIFO del detalle (#556): a la izquierda, los lotes de los
// que salen unidades; a la derecha, adónde van; entre ellos, una cinta por
// enlace con el color de su destino. Por debajo de 28rem de ancho se apila.
// Cada tarjeta lleva en chips adónde va cada parte: es la alternativa en
// texto de las cintas, y la frase de la figura resume el conjunto.

type Tx = TransactionDetail['transaction']
type Lots = TransactionDetail['lots']

/** Tarjetas de «Salen de» a la vista; el resto, plegadas. */
const VISIBLE_LOTS = 4

const toneOf = (v: number) => (Math.abs(v) < 0.005 ? 'border-border text-fg-muted' : v > 0 ? 'border-positive/35 bg-positive/10 text-positive-ink' : 'border-negative/35 bg-negative/10 text-negative-ink')
const chip = 'inline-flex items-center gap-1 h-6 px-2 rounded-md border text-xs font-medium whitespace-nowrap'

/**
 * Lleva el foco a la vida de un lote, más abajo en el mismo panel: a su lote
 * lógico, que reúne los lotes que el motor abre al traspasar.
 */
function goToLot(id: string) {
  const el = document.querySelector<HTMLElement>(`[data-lot-ids~="${CSS.escape(id)}"]`) ?? document.getElementById(lotAnchor(id))
  el?.scrollIntoView({ block: 'nearest' })
  el?.focus()
}

/** Nombre accesible de una tarjeta pulsable: adónde lleva y qué contiene, porque sustituye a su texto. */
function sourceName(s: FlowSource, title: string): string {
  const fates = s.fates.map(f => `${f.label}, ${FATE_LABEL[f.fate].toLowerCase()}`).join('; ')
  const result = s.result !== null ? `; resultado ${signedEur(s.result)}` : ''
  // Empieza por lo que se ve (WCAG 2.5.3) y acaba diciendo adónde lleva.
  return `${title}, ${formatAmount(s.quantity, 8)} ${s.asset} en ${s.wallet} (${fates}${result}). Ver en Vida del lote`
}

function SourceCard({ s, title, button }: { s: FlowSource; title: string; button: boolean }) {
  const via = lotOrigin(s.consumed[0]).via
  const body = (
    <>
      <span className="flex justify-between gap-2 items-baseline">
        <span className="text-[13.5px] font-semibold text-fg">{title}</span>
        <span className="mono text-[13.5px] font-semibold text-fg shrink-0">{formatAmount(s.quantity, 8)} {s.asset}</span>
      </span>
      <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-fg-subtle">
        <span className={`${chip} border-border bg-overlay/5 text-fg`}><Wallet size={12} aria-hidden="true" className="text-fg-subtle" />{s.wallet}</span>
        <span className="mono">coste {preciseEur(s.cost)}</span>
        {s.result !== null && <span className={`${chip} mono ${toneOf(s.result)}`}>{signedEur(s.result)}</span>}
        {via && <span className={`${chip} border-border text-fg-muted`}>{via === 'traspaso' ? 'Llegó por un traspaso' : 'Repuesto por el FIFO global'}</span>}
      </span>
      <span className="mt-2 flex flex-wrap gap-1.5">
        {s.fates.map(f => (
          <span key={`${f.fate}-${f.destKey}`} className={`${chip} ${FATE_CHIP[f.fate]}`}>
            <span className="mono">{f.label}</span><span className="sr-only"> ({FATE_LABEL[f.fate].toLowerCase()})</span>
          </span>
        ))}
      </span>
    </>
  )
  const cls = 'block w-full text-left rounded-xl border border-border bg-background-secondary px-3 py-2.5'
  return button
    ? (
      <button type="button" data-flow-src={s.lotId} onClick={() => goToLot(s.lotId)} aria-label={sourceName(s, title)}
        className={`${cls} hover:border-brand/45 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand`}>
        {body}
      </button>
    )
    : <div data-flow-src={s.lotId} className={cls}>{body}</div>
}

const DEST_BORDER = { tax: 'border-l-warning', new: 'border-l-info', move: 'border-l-fg-subtle/50' } as const

function DestCard({ d, button }: { d: FlowDestination; button: boolean }) {
  const fate = destFate(d)
  const sub = d.kind === 'nuevo' ? 'Entra en tu cartera con su coste' : fate === 'move' ? 'Con la fecha y el coste de su compra' : 'Sale de tu cartera con su resultado'
  return (
    <li data-flow-dst={d.key} className={`rounded-xl border border-border border-l-[3px] ${DEST_BORDER[fate]} bg-background-secondary px-3 py-2.5`}>
      <div className="flex justify-between gap-2 items-baseline">
        <span className="text-[13.5px] font-semibold text-fg">{d.label}</span>
        <span className="mono text-[13.5px] font-semibold text-fg shrink-0">{formatAmount(d.quantity, 8)} {d.asset}</span>
      </div>
      <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-fg-subtle">
        <span className={`${chip} ${FATE_CHIP[fate]}`}>{FATE_LABEL[fate]}</span>
        {sub}{d.lotIds.length > 1 ? ` · ${d.lotIds.length} lotes` : ''}
      </p>
      {button && (
        <button type="button" onClick={() => goToLot(d.lotIds[0])}
          aria-label={`${d.lotIds.length > 1 ? 'Ver estos lotes' : 'Ver el lote'}: ${d.label.charAt(0).toLowerCase()}${d.label.slice(1)} (${formatAmount(d.quantity, 8)} ${d.asset}), en Vida del lote`}
          className="mt-1 inline-flex items-center min-h-6 text-brand-ink hover:underline rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
          {d.lotIds.length > 1 ? 'Ver estos lotes' : 'Ver el lote'}
        </button>
      )}
    </li>
  )
}

export function FifoFlow({ tx, fifo, lots = [] }: {
  tx: Tx; fifo: TransactionDetail['fifo']
  /** Lotes lógicos: un solo enlace a Vida del lote por lote lógico, y el título con su compra. */
  lots?: Lots
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const summary = flowSummary(fifo)
  const sources = useMemo(() => flowSources(fifo), [fifo])
  const dests = useMemo(() => flowDestinations(fifo), [fifo])
  const links = useMemo<RibbonLink[]>(() => sources.flatMap(s => s.fates.filter(f => f.destKey).map(f => ({ from: s.lotId, to: f.destKey!, quantity: f.quantity, fate: f.fate }))), [sources])
  if (fifo.consumed.length === 0 && fifo.opened.length === 0) return <p className="text-[13px] text-fg-subtle">{summary}</p>

  // Un enlace por lote lógico, en el primer sitio del diagrama donde aparece.
  const lotOf = new Map(lots.flatMap(l => l.lot_ids.map(id => [id, l] as const)))
  const seen = new Set<string>()
  const firstOf = (lotId: string) => {
    const root = lotOf.get(lotId)?.root_lot_id ?? lotId
    if (seen.has(root)) return false
    seen.add(root)
    return true
  }
  const titleOf = (s: FlowSource) => {
    if (s.sinLote) return 'Sin lote registrado'
    const logical = lotOf.get(s.lotId)
    const date = fmtDate(s.acquiredAt).date
    return logical ? `${opMetaOf({ operation_type: logical.origin.operation_type }).label} del ${date}` : `Lote adquirido el ${date}`
  }
  const srcButtons = new Set(sources.filter(s => !s.sinLote && firstOf(s.lotId)).map(s => s.lotId))
  const dstButtons = new Set(dests.filter(d => d.lotIds.length > 0 && firstOf(d.lotIds[0])).map(d => d.key))
  const two = sources.length > 0 && dests.length > 0
  const card = (s: FlowSource) => <li key={s.lotId}><SourceCard s={s} title={titleOf(s)} button={srcButtons.has(s.lotId)} /></li>
  const meta = opMetaOf(tx)

  return (
    <figure className="@container text-xs m-0">
      <figcaption className="sr-only">{summary}</figcaption>
      <p className="flex items-center gap-2 rounded-xl border border-brand/35 bg-brand/10 px-3 py-2 mb-3.5 text-[13px] text-fg">
        <span className="font-semibold">{meta.label}</span> · {fmtDate(tx.timestamp).date} · <span className="mono">{formatAmount(tx.amount, 8)} {tx.asset}</span>
      </p>
      <div ref={rootRef} className={two ? 'grid grid-cols-1 @[34rem]:grid-cols-[minmax(0,1fr)_64px_minmax(0,1fr)]' : ''}>
        {sources.length > 0 && (
          <div className="row-start-1 col-start-1">
            <h4 className="text-[13px] font-semibold text-fg-muted mb-2">Salen de</h4>
            <ol className="space-y-2.5">{sources.slice(0, VISIBLE_LOTS).map(card)}</ol>
            {sources.length > VISIBLE_LOTS && (
              <details className="group mt-2.5">
                <summary className="cursor-pointer inline-flex items-center gap-1 min-h-6 text-[13px] text-brand-ink rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
                  <ChevronDown size={14} aria-hidden="true" className="transition-transform group-open:rotate-180" />
                  <span className="group-open:hidden">Ver los otros {sources.length - VISIBLE_LOTS} lotes</span>
                  <span className="hidden group-open:inline">Ocultar los otros {sources.length - VISIBLE_LOTS} lotes</span>
                </summary>
                <ol className="mt-2.5 space-y-2.5">{sources.slice(VISIBLE_LOTS).map(card)}</ol>
              </details>
            )}
          </div>
        )}
        {two && <FlowRibbons links={links} rootRef={rootRef} />}
        {two && <div className="flex justify-center py-2 text-fg-subtle @[34rem]:hidden" aria-hidden="true"><ArrowDown size={16} /></div>}
        {dests.length > 0 && (
          <div className="@[34rem]:row-start-1 @[34rem]:col-start-3">
            <h4 className="text-[13px] font-semibold text-fg-muted mb-2">Van a</h4>
            <ol className="space-y-2.5">{dests.map(d => <DestCard key={d.key} d={d} button={dstButtons.has(d.key)} />)}</ol>
          </div>
        )}
      </div>
    </figure>
  )
}
