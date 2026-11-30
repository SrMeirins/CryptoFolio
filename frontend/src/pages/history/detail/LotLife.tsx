import type { ConsumptionRole, TransactionDetail } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'
import { fmtDate } from '../helpers'
import { roleText, signedEur, usedFraction } from './fifoText'
import { OpLink } from './OpLink'
import { lotAnchor } from './fifoFlow'

// Vida de los lotes que toca la operación (#556): la operación que abre cada
// lote, los traslados y ventas que lo usaron (esta incluida, marcada) y
// cuánto queda. Los lotes que abre la operación vienen de #373 y #405.

type Fifo = TransactionDetail['fifo']

interface Use {
  transaction_id: string; operation_type: string; tx_asset?: string | null; timestamp: string; quantity: number | null
  fiscal_event_type: 'GAIN' | 'LOSS' | 'NONE'; role: ConsumptionRole; destination_name: string | null
  gain_loss_eur?: number | null
}

interface LotView {
  id: string; title: string; wallet: string; asset: string
  /** Operación que abre el lote; en uno que abre esta, la de origen de sus unidades (traslado). */
  origin: { id: string; operation_type: string; timestamp: string } | null
  openedHere: boolean
  original: number | null; remaining: number | null; uses: Use[]
}

/** Barra de lo consumido de un lote, con su texto («Sin usar X de Y» o «Usado por completo»). */
function LotUsage({ original, remaining }: { original: number | null; remaining: number | null }) {
  const used = usedFraction(original, remaining)
  const closed = (remaining ?? 0) <= 0
  const text = closed ? 'Usado por completo' : `Sin usar ${formatAmount(remaining ?? 0, 8)} de ${formatAmount(original ?? 0, 8)}`
  return (
    <div className="mt-1.5">
      <div className="flex justify-between gap-2 text-fg-subtle">
        <span>{text}</span>
        {!closed && used > 0 && <span className="mono">{Math.round(used * 100)} % usado</span>}
      </div>
      <div className="mt-1 h-1 rounded-full bg-overlay/10 overflow-hidden" aria-hidden="true">
        <div className="h-full rounded-full bg-brand-solid" style={{ width: `${used * 100}%` }} />
      </div>
    </div>
  )
}

function lots(fifo: Fifo): LotView[] {
  const seen = new Set<string>()
  const consumed: LotView[] = []
  for (const c of fifo.consumed) {
    if (seen.has(c.lot_id) || !c.lot) continue
    seen.add(c.lot_id)
    consumed.push({
      id: c.lot_id, title: `Lote de ${opMetaOf({ operation_type: c.origin.operation_type }).label.toLowerCase()} del ${fmtDate(c.origin.timestamp).date}`,
      wallet: c.wallet_name, asset: c.asset, origin: c.origin, openedHere: false,
      original: c.lot.quantity_original, remaining: c.lot.quantity_remaining, uses: c.lot.consumed_by,
    })
  }
  const opened: LotView[] = fifo.opened.map(l => ({
    id: l.id, title: l.source ? `Lote trasladado a ${l.wallet_name}` : `Lote abierto en ${l.wallet_name}`,
    wallet: l.wallet_name, asset: l.asset, origin: l.source, openedHere: true,
    original: l.quantity_original, remaining: l.quantity_remaining, uses: l.consumed_by,
  }))
  return [...consumed, ...opened]
}

export function LotLife({ txId, fifo, onOpen }: { txId: string; fifo: Fifo; onOpen: (id: string) => void }) {
  const views = lots(fifo)
  if (views.length === 0) return null
  return (
    <ul className="space-y-2 text-xs">
      {views.map(v => (
        <li key={v.id} id={lotAnchor(v.id)} tabIndex={-1}
          className="rounded-lg border border-border px-3 py-2 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
          <div className="flex justify-between gap-2">
            <span className="text-fg font-medium">{v.title}</span>
            <span className="mono text-fg-muted shrink-0">{formatAmount(v.original ?? 0, 8)} {v.asset}</span>
          </div>
          <ol className="mt-1.5 space-y-0.5 border-l border-border pl-2" aria-label="Operaciones que han tocado este lote">
            {v.origin && (
              <li>
                <OpLink id={v.origin.id} op={v.origin.operation_type} at={v.origin.timestamp} onOpen={onOpen} />
                <span className="text-fg-subtle"> · {v.openedHere ? 'origen de las unidades' : 'abre el lote'}</span>
              </li>
            )}
            {v.openedHere && <li><span className="text-fg font-medium">Esta operación</span><span className="text-fg-subtle"> · abre el lote</span></li>}
            {v.uses.map(u => (
              <li key={`${u.transaction_id}-${u.role}-${u.quantity}`} className="flex flex-wrap justify-between gap-x-2">
                <span>
                  {u.transaction_id === txId
                    ? <span className="text-fg font-medium">Esta operación</span>
                    : <OpLink id={u.transaction_id} op={u.operation_type} at={u.timestamp} onOpen={onOpen} />}
                  <span className="text-fg-subtle"> · {roleText(u.role, u.destination_name, true, { operation_type: u.operation_type, asset: u.tx_asset })}</span>
                </span>
                <span className="mono text-fg-subtle">
                  {formatAmount(u.quantity ?? 0, 8)}
                  {u.fiscal_event_type !== 'NONE' && u.gain_loss_eur !== undefined && <> · {signedEur(u.gain_loss_eur)}</>}
                </span>
              </li>
            ))}
          </ol>
          <LotUsage original={v.original} remaining={v.remaining} />
        </li>
      ))}
    </ul>
  )
}
