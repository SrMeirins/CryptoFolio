import type { LotChainStep, LotUse, TransactionDetail } from '../../../api/portfolio'
import { formatAmount } from '../../../utils/format'
import { lotAnchor } from './fifoFlow'
import { roleText, signedEur, usedFraction } from './fifoText'
import { feeGroupText, lotLifeTitle } from './lotLifeText'
import { OpLink } from './OpLink'

// Vida de los lotes que toca la operación (#556): el título dice cuándo se
// adquirieron las unidades y con qué operación (no la fecha de un traspaso);
// el recorrido sigue la cadena real del lote (origin_lot_id): compra,
// traspaso 1, traspaso 2…; y las operaciones que lo usaron, con las comisiones
// de red agrupadas en una línea desplegable que explica qué wallet las pagó.

type Fifo = TransactionDetail['fifo']
/** Un paso de la cadena abierto por otra operación es una reubicación del FIFO global (#476). */
const MOVE_OPS = new Set(['WITHDRAW', 'TRANSFER_INTERNAL'])
/** Verbo de un paso de la cadena: el backend dice si fue traspaso o reubicación; si no, por el tipo. */
function stepVerb(s: LotChainStep): string {
  const moved = s.kind ? s.kind === 'traspaso' : MOVE_OPS.has(s.operation_type)
  return moved ? 'lo traspasa' : 'lo reubica (FIFO global)'
}

const tone = (v: number) => (Math.abs(v) < 0.005 ? 'text-fg-muted' : v > 0 ? 'text-positive' : 'text-negative')

interface LotView {
  id: string; wallet: string; asset: string; acquiredAt: string
  chain: LotChainStep[]
  /** Operación que abrió el lote si no hay cadena (datos antiguos). */
  fallbackOrigin: { id: string; operation_type: string; timestamp: string } | null
  original: number | null; remaining: number | null; uses: LotUse[]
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
        {!closed && used > 0 && <span className="mono">{used < 0.01 ? '< 1' : Math.round(used * 100)} % usado</span>}
      </div>
      <div className="mt-1 h-1 rounded-full bg-overlay/10 overflow-hidden" aria-hidden="true">
        <div className="h-full rounded-full bg-brand-solid" style={{ width: `${used * 100}%` }} />
      </div>
    </div>
  )
}

/**
 * Operación que abrió el lote original. Si la cadena empieza en un traspaso
 * (origen borrado o fuera del límite), no se conoce: el título solo da la fecha.
 */
function chainOrigin(v: LotView): string | null {
  const first = v.chain[0]?.operation_type ?? v.fallbackOrigin?.operation_type ?? null
  return first && MOVE_OPS.has(first) ? null : first
}

function lots(fifo: Fifo): LotView[] {
  const seen = new Set<string>()
  const consumed: LotView[] = []
  for (const c of fifo.consumed) {
    if (seen.has(c.lot_id) || !c.lot) continue
    seen.add(c.lot_id)
    consumed.push({
      id: c.lot_id, wallet: c.wallet_name, asset: c.asset, acquiredAt: c.opened_at,
      chain: c.lot.chain ?? [], fallbackOrigin: c.origin,
      original: c.lot.quantity_original, remaining: c.lot.quantity_remaining, uses: c.lot.consumed_by,
    })
  }
  const opened: LotView[] = fifo.opened.map(l => ({
    id: l.id, wallet: l.wallet_name, asset: l.asset, acquiredAt: l.opened_at,
    chain: l.chain ?? [], fallbackOrigin: null,
    original: l.quantity_original, remaining: l.quantity_remaining, uses: l.consumed_by,
  }))
  return [...consumed, ...opened]
}

function Step({ s, first, txId, onOpen }: { s: LotChainStep; first: boolean; txId: string; onOpen: (id: string) => void }) {
  const what = first ? `en ${s.wallet_name}` : `a ${s.wallet_name}`
  return (
    <li>
      {s.transaction_id === txId
        ? <span className="text-fg font-medium">Esta operación</span>
        : <OpLink id={s.transaction_id} op={s.operation_type} at={s.timestamp} onOpen={onOpen} />}
      <span className="text-fg-subtle"> · {first ? 'abre el lote' : stepVerb(s)} {what}</span>
    </li>
  )
}

function UseLine({ u, txId, onOpen }: { u: LotUse; txId: string; onOpen: (id: string) => void }) {
  return (
    <li className="flex flex-wrap justify-between gap-x-2">
      <span>
        {u.transaction_id === txId
          ? <span className="text-fg font-medium">Esta operación</span>
          : <OpLink id={u.transaction_id} op={u.operation_type} at={u.timestamp} onOpen={onOpen} />}
        <span className="text-fg-subtle"> · {roleText(u.role, u.destination_name, true, { operation_type: u.operation_type, asset: u.tx_asset })}</span>
      </span>
      <span className="mono text-fg-subtle">
        {formatAmount(u.quantity ?? 0, 8)}
        {u.fiscal_event_type !== 'NONE' && u.gain_loss_eur != null && <> · <span className={tone(u.gain_loss_eur)}>{signedEur(u.gain_loss_eur)}</span></>}
      </span>
    </li>
  )
}

export function LotLife({ txId, fifo, onOpen }: { txId: string; fifo: Fifo; onOpen: (id: string) => void }) {
  const views = lots(fifo)
  if (views.length === 0) return null
  return (
    <ul className="space-y-2 text-xs">
      {views.map(v => {
        const fees = v.uses.filter(u => u.role === 'comision_red')
        const others = v.uses.filter(u => u.role !== 'comision_red')
        const feeText = feeGroupText(fees, v.wallet, v.asset)
        return (
          <li key={v.id} id={lotAnchor(v.id)} tabIndex={-1}
            className="rounded-lg border border-border px-3 py-2 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
            <div className="flex justify-between gap-2">
              <span className="text-fg font-medium">{lotLifeTitle(v.acquiredAt, chainOrigin(v))}</span>
              <span className="mono text-fg-muted shrink-0">{formatAmount(v.original ?? 0, 8)} {v.asset}</span>
            </div>
            <p className="text-fg-subtle">{(v.remaining ?? 0) > 0 ? `Ahora en ${v.wallet}` : `Estaba en ${v.wallet}`}</p>

            <h5 className="mt-1.5 text-fg-muted font-medium">Recorrido</h5>
            <ol className="mt-0.5 space-y-0.5 border-l border-border pl-2" aria-label="Recorrido del lote">
              {v.chain.length > 0
                ? v.chain.map((s, i) => <Step key={s.lot_id} s={s} first={i === 0} txId={txId} onOpen={onOpen} />)
                : v.fallbackOrigin && (
                  <li><OpLink id={v.fallbackOrigin.id} op={v.fallbackOrigin.operation_type} at={v.fallbackOrigin.timestamp} onOpen={onOpen} /><span className="text-fg-subtle"> · abre el lote</span></li>
                )}
            </ol>

            {(others.length > 0 || feeText) && <h5 className="mt-1.5 text-fg-muted font-medium">Operaciones que lo usaron</h5>}
            {others.length > 0 && (
              <ol className="mt-0.5 space-y-0.5 border-l border-border pl-2" aria-label="Operaciones que han usado este lote">
                {others.map((u, i) => <UseLine key={u.consumption_id ?? `${u.transaction_id}-${i}`} u={u} txId={txId} onOpen={onOpen} />)}
              </ol>
            )}
            {feeText && (
              <details className="mt-1 border-l border-border pl-2">
                <summary className="cursor-pointer rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
                  <span className="text-fg">{feeText.summary}</span>
                  {' · '}<span className={`mono ${tone(feeText.result)}`}>{signedEur(feeText.result)}</span>
                </summary>
                <p className="mt-1 text-fg-subtle">{feeText.help}</p>
                <ol className="mt-1 space-y-0.5" aria-label="Comisiones de red pagadas con este lote">
                  {fees.map((u, i) => <UseLine key={u.consumption_id ?? `${u.transaction_id}-${i}`} u={u} txId={txId} onOpen={onOpen} />)}
                </ol>
              </details>
            )}
            <LotUsage original={v.original} remaining={v.remaining} />
          </li>
        )
      })}
    </ul>
  )
}
