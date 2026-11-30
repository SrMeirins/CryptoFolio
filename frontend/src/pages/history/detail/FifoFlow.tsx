import { ArrowDown } from 'lucide-react'
import type { TransactionDetail } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'
import { fmtDate } from '../helpers'
import { flowDestinations, flowSummary, lotAnchor, lotOrigin, sourceGroups } from './fifoFlow'
import { preciseEur, signedEur } from './fifoText'
import { OpLink } from './OpLink'

// Diagrama de flujo FIFO del detalle (#556): de qué lotes salen las unidades,
// agrupados por lo que se hace con ellos; la operación; y adónde van,
// agrupado por destino. Se lee de arriba abajo y en el orden del tabulador.
// El resumen corto de arriba es su alternativa en texto.

type Tx = TransactionDetail['transaction']
const tone = (v: number | null) => (v === null || Math.abs(v) < 0.005 ? 'text-fg-muted' : v > 0 ? 'text-positive' : 'text-negative')

function Connector() {
  return <div className="flex justify-center text-fg-subtle" aria-hidden="true"><ArrowDown size={14} /></div>
}

/**
 * Lleva el foco a la vida de un lote, más abajo en el mismo panel: a su lote
 * lógico, que reúne los lotes que el motor abre al traspasar (#556).
 */
function goToLot(id: string) {
  const el = document.querySelector<HTMLElement>(`[data-lot-ids~="${CSS.escape(id)}"]`) ?? document.getElementById(lotAnchor(id))
  el?.scrollIntoView({ block: 'nearest' })
  el?.focus()
}

/** Botón a la vida de uno o varios lotes, con nombre accesible propio (hay varios en el diagrama). */
function LotButton({ id, name, many = false }: { id: string; name: string; many?: boolean }) {
  const text = many ? 'Ver estos lotes en Vida del lote' : 'Ver la vida de este lote'
  return (
    <button type="button" onClick={() => goToLot(id)} aria-label={`${text}: ${name}`}
      className="inline-flex items-center min-h-6 text-brand-ink hover:underline rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
      {text}
    </button>
  )
}

/** Lotes de un grupo de «Salen de» a la vista; el resto, plegados (#556). */
const VISIBLE_LOTS = 3

/** Un lote de «Salen de»: cuándo se adquirió, dónde está, de dónde viene y su coste. */
function SourceLot({ c, onOpen, button }: { c: TransactionDetail['fifo']['consumed'][number]; onOpen: (id: string) => void; button: boolean }) {
  const origin = lotOrigin(c)
  return (
    <li className="px-3 py-1.5">
      <div className="flex justify-between gap-2">
        <span className="text-fg">Lote adquirido el {fmtDate(c.opened_at).date} · {c.wallet_name}</span>
        <span className="mono text-fg-muted shrink-0">{formatAmount(c.quantity ?? 0, 8)} {c.asset}</span>
      </div>
      <div className="flex flex-wrap justify-between gap-x-2 mt-0.5 text-fg-subtle">
        <span>Viene de <OpLink id={c.origin.id} op={c.origin.operation_type} at={c.origin.timestamp} onOpen={onOpen} /></span>
        <span className="mono">
          coste {preciseEur(c.cost_eur ?? 0)}
          {c.fiscal_event_type !== 'NONE' && <> · <span className={tone(c.gain_loss_eur)}>{signedEur(c.gain_loss_eur)}</span></>}
        </span>
      </div>
      {origin.note && <p className="mt-0.5 text-fg-subtle">{origin.note}</p>}
      {button && (
        <div className="mt-0.5">
          <LotButton id={c.lot_id} name={`${formatAmount(c.quantity ?? 0, 8)} ${c.asset} adquiridos el ${fmtDate(c.opened_at).date} en ${c.wallet_name}`} />
        </div>
      )}
    </li>
  )
}

export function FifoFlow({ tx, fifo, lots = [], onOpen }: {
  tx: Tx; fifo: TransactionDetail['fifo']
  /** Lotes lógicos (#556): un solo botón «Ver la vida» por lote lógico. */
  lots?: TransactionDetail['lots']
  onOpen: (id: string) => void
}) {
  const summary = flowSummary(fifo)
  if (fifo.consumed.length === 0 && fifo.opened.length === 0) return <p className="text-xs text-fg-subtle">{summary}</p>
  const groups = sourceGroups(fifo, tx)
  const dests = flowDestinations(fifo)
  // Un botón por lote lógico, en el primer sitio del diagrama donde aparece.
  const rootOf = new Map(lots.flatMap(l => l.lot_ids.map(id => [id, l.root_lot_id] as const)))
  const seen = new Set<string>()
  const firstOf = (lotId: string) => {
    const root = rootOf.get(lotId) ?? lotId
    if (seen.has(root)) return false
    seen.add(root)
    return true
  }
  const sourceButtons = new Set(groups.flatMap(g => g.lots).filter(c => firstOf(c.lot_id)).map(c => c.id))
  const destButtons = new Set(dests.filter(d => d.lotIds.length > 0 && firstOf(d.lotIds[0])).map(d => d.key))
  return (
    <figure className="space-y-2 text-xs">
      <figcaption className="text-fg">{summary}</figcaption>
      {groups.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-fg-muted mb-1.5">Salen de</h4>
          <div className="space-y-2">
            {groups.map(g => (
              <section key={g.key} aria-label={g.title} className="rounded-lg border border-border">
                <div className="flex justify-between gap-2 px-3 pt-2">
                  <span className="font-medium text-fg">{g.title}</span>
                  <span className="mono text-fg-muted shrink-0">{formatAmount(g.quantity, 8)} {g.asset}</span>
                </div>
                <p className="px-3 text-fg-subtle">{g.explanation}{g.lots.length > 1 ? ` De ${g.lots.length} lotes, los más antiguos primero.` : ''}</p>
                <ol className="mt-1.5 divide-y divide-border border-t border-border">
                  {g.lots.slice(0, VISIBLE_LOTS).map(c => <SourceLot key={c.id} c={c} onOpen={onOpen} button={sourceButtons.has(c.id)} />)}
                </ol>
                {g.lots.length > VISIBLE_LOTS && (
                  <details className="border-t border-border">
                    <summary className="cursor-pointer px-3 py-1.5 text-brand-ink rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
                      Ver los otros {g.lots.length - VISIBLE_LOTS} lotes
                    </summary>
                    <ol className="divide-y divide-border border-t border-border">
                      {g.lots.slice(VISIBLE_LOTS).map(c => <SourceLot key={c.id} c={c} onOpen={onOpen} button={sourceButtons.has(c.id)} />)}
                    </ol>
                  </details>
                )}
              </section>
            ))}
          </div>
        </div>
      )}
      {groups.length > 0 && <Connector />}
      <div className="rounded-lg bg-brand/10 border border-brand/30 px-3 py-2 text-fg">
        <span className="font-medium">{opMetaOf(tx).label}</span> · {fmtDate(tx.timestamp).date} · <span className="mono">{formatAmount(tx.amount, 8)} {tx.asset}</span>
      </div>
      {dests.length > 0 && <Connector />}
      {dests.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-fg-muted mb-1.5">Van a</h4>
          <ol className="space-y-1.5">
            {dests.map(d => (
              <li key={d.key} className={`rounded-lg border px-3 py-2 ${d.neutral ? 'border-dashed border-border' : 'border-border'}`}>
                <div className="flex justify-between gap-2">
                  <span className="text-fg font-medium">{d.label}</span>
                  <span className="mono text-fg-muted shrink-0">{formatAmount(d.quantity, 8)} {d.asset}</span>
                </div>
                <p className="mt-0.5 text-fg-subtle">
                  {d.neutral ? 'Sin efecto fiscal' : d.kind === 'nuevo' ? 'Entra en tu cartera con su coste' : 'Sale de tu cartera: tiene ganancia o pérdida'}
                  {d.lotIds.length > 1 ? ` · ${d.lotIds.length} lotes, cada uno con la fecha y el coste de su compra` : ''}
                </p>
                {destButtons.has(d.key) && (
                  <div className="mt-0.5">
                    <LotButton id={d.lotIds[0]} many={d.lotIds.length > 1} name={`${d.label.charAt(0).toLowerCase()}${d.label.slice(1)} (${formatAmount(d.quantity, 8)} ${d.asset})`} />
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </figure>
  )
}
