import { ArrowDown } from 'lucide-react'
import type { TransactionDetail } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'
import { fmtDate } from '../helpers'
import { flowDestinations, flowSummary, lotAnchor } from './fifoFlow'
import { preciseEur, roleText, signedEur } from './fifoText'
import { OpLink } from './OpLink'

// Diagrama de flujo FIFO del detalle (#556): de qué lotes salen las unidades,
// la operación y adónde van. Se lee de arriba abajo y en el orden del
// tabulador: cada lote enlaza con la operación que lo abrió y cada lote de
// destino con su vida. La frase de arriba es su alternativa en texto.

type Tx = TransactionDetail['transaction']
const tone = (v: number | null) => (v === null || Math.abs(v) < 0.005 ? 'text-fg-muted' : v > 0 ? 'text-positive' : 'text-negative')

function Connector() {
  return <div className="flex justify-center text-fg-subtle" aria-hidden="true"><ArrowDown size={14} /></div>
}

/** Lleva el foco a la vida de un lote, más abajo en el mismo panel. */
function goToLot(id: string) {
  const el = document.getElementById(lotAnchor(id))
  el?.scrollIntoView({ block: 'nearest' })
  el?.focus()
}

/** Botón a la vida de un lote, con nombre accesible propio (hay varios en el diagrama). */
function LotButton({ id, name }: { id: string; name: string }) {
  return (
    <button type="button" onClick={() => goToLot(id)} aria-label={name}
      className="mt-1 text-brand-ink hover:underline rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
      Ver la vida de este lote
    </button>
  )
}

export function FifoFlow({ tx, fifo, onOpen }: { tx: Tx; fifo: TransactionDetail['fifo']; onOpen: (id: string) => void }) {
  const summary = flowSummary(fifo)
  if (fifo.consumed.length === 0 && fifo.opened.length === 0) return <p className="text-xs text-fg-subtle">{summary}</p>
  const dests = flowDestinations(fifo)
  return (
    <figure className="space-y-2 text-xs">
      <figcaption className="text-fg-muted">{summary}</figcaption>
      {fifo.consumed.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-fg-muted mb-1.5">Salen de</h4>
          <ol className="space-y-1.5">
            {fifo.consumed.map(c => (
              <li key={c.id} className="rounded-lg border border-border px-3 py-2">
                <div className="flex justify-between gap-2">
                  <span className="text-fg">Lote de <OpLink id={c.origin.id} op={c.origin.operation_type} at={c.origin.timestamp} onOpen={onOpen} /></span>
                  <span className="mono text-fg-muted shrink-0">{formatAmount(c.quantity ?? 0, 8)} {c.asset}</span>
                </div>
                <div className="flex flex-wrap justify-between gap-x-2 mt-1 text-fg-subtle">
                  <span>{c.wallet_name} · {roleText(c.role, c.destination_name, true)}</span>
                  <span className="mono">
                    coste {preciseEur(c.cost_eur ?? 0)}
                    {c.fiscal_event_type === 'NONE'
                      ? ' · sin efecto fiscal'
                      : <> · <span className={tone(c.gain_loss_eur)}>{signedEur(c.gain_loss_eur)}</span></>}
                  </span>
                </div>
                <LotButton id={c.lot_id} name={`Ver la vida de este lote: del que salen ${formatAmount(c.quantity ?? 0, 8)} ${c.asset} en ${c.wallet_name}`} />
              </li>
            ))}
          </ol>
        </div>
      )}
      {fifo.consumed.length > 0 && <Connector />}
      <div className="rounded-lg bg-brand/10 border border-brand/30 px-3 py-2 text-fg">
        <span className="font-medium">{opMetaOf(tx).label}</span> · {fmtDate(tx.timestamp).date} · <span className="mono">{formatAmount(tx.amount, 8)} {tx.asset}</span>
      </div>
      {dests.length > 0 && <Connector />}
      {dests.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-fg-muted mb-1.5">Van a</h4>
          {fifo.opened.filter(l => l.source).length > 1 && (
            <p className="mb-1.5 text-fg-subtle">
              Un lote por cada compra de origen: cada uno conserva su fecha y su coste, que es lo que usa el FIFO al vender.
            </p>
          )}
          <ol className="space-y-1.5">
            {dests.map(d => (
              <li key={d.key} className={`rounded-lg border px-3 py-2 ${d.neutral ? 'border-dashed border-border' : 'border-border'}`}>
                <div className="flex justify-between gap-2">
                  <span className="text-fg">{d.label}{d.neutral && <span className="text-fg-subtle"> · sin efecto fiscal</span>}</span>
                  <span className="mono text-fg-muted shrink-0">{formatAmount(d.quantity, 8)} {d.asset}</span>
                </div>
                {d.lotId && <LotButton id={d.lotId} name={`Ver la vida de este lote: ${d.label.charAt(0).toLowerCase()}${d.label.slice(1)} (${formatAmount(d.quantity, 8)} ${d.asset})`} />}
              </li>
            ))}
          </ol>
        </div>
      )}
    </figure>
  )
}
