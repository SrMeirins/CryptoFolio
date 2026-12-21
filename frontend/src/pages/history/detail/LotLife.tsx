import type { ReactNode } from 'react'
import { ChevronDown, FileText, MapPin, Route } from 'lucide-react'
import type { LogicalLot, LogicalLotUse, LogicalRouteStep } from '../../../api/portfolio'
import { Notice, Tooltip } from '../../../components/ui'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'
import { fmtDate } from '../helpers'
import { lotAnchor } from './fifoFlowModel'
import { roleText, signedEur } from './fifoText'
import { feeGroupText, lotLifeTitle, lotSegments, splitLotLines, thisOperationText, usageText, usedPercentText, type LotSegment, type RouteLine } from './lotLifeText'
import { OpLink } from './OpLink'
import { segmentShares } from './unitBarModel'

// Vida del lote (#556): una tarjeta por compra original (lote lógico). Los
// lotes que el motor FIFO abre al traspasar o reubicar se funden en ella. La
// barra reparte lo adquirido entre lo usado y lo que queda en cada wallet;
// «Ahora en» lo dice en tarjetas; el recorrido es una línea de tiempo con la
// compra y los traspasos; y los usos, las operaciones que lo gastaron con su
// resultado. Un traspaso no usa el lote: solo lo cambia de sitio.

const tone = (v: number) => (Math.abs(v) < 0.005 ? 'text-fg-muted' : v > 0 ? 'text-positive-ink' : 'text-negative-ink')
const SEG_FILL: Record<LotSegment['kind'], string> = { tax: 'bg-warning', move: 'fx-hatch', wallet: '' }
// Los tonos de wallet llevan un borde: entre ellos y con el fondo no llegan a
// 3:1, y el borde los separa; la leyenda dice además cuál es cada uno.
const RING = 'shadow-[inset_0_0_0_1px_var(--cf-fg-subtle)]'
const SHADE = { 1: `bg-lot-w1 ${RING}`, 2: `bg-lot-w2 ${RING}`, 3: `bg-lot-w3 ${RING}` } as const
const fill = (s: LotSegment) => (s.kind === 'wallet' ? SHADE[s.shade ?? 1] : SEG_FILL[s.kind])

/** Qué hace un paso del recorrido con el lote. */
function stepText(s: LogicalRouteStep): string {
  if (s.kind === 'origen') return `abre el lote en ${s.to_wallet}`
  const from = s.from_wallet ? ` de ${s.from_wallet}` : ''
  return s.kind === 'traspaso'
    ? `traspasa ${formatAmount(s.quantity, 8)}${from} a ${s.to_wallet}`
    : `reasigna ${formatAmount(s.quantity, 8)}${from} a ${s.to_wallet} (FIFO global, sin envío)`
}

/** Papel de un uso sin repetir el nombre de la operación («Venta · venta»). */
function roleOfUse(u: LogicalLotUse): string {
  const role = roleText(u.role, u.destination_name, true, u.fee_payment)
  return `${role}${u.fiscal_event_type === 'NONE' ? ', sin efecto fiscal' : u.fiscal_event_type === 'NO_COMPUTABLE' ? ', no computa' : ''}`
}

const showResult = (u: LogicalLotUse) => u.fiscal_event_type !== 'NONE' && u.gain_loss_eur != null

function Who({ id, op, at, txId, onOpen }: { id: string; op: string; at: string; txId: string; onOpen: (id: string) => void }) {
  return id === txId
    ? <span className="inline-flex items-center h-5.5 px-1.5 rounded-md border border-brand/45 bg-brand/12 text-xs font-medium text-brand-ink">Esta operación</span>
    : <OpLink id={id} op={op} at={at} onOpen={onOpen} />
}

function Step({ line, first, txId, onOpen }: { line: RouteLine<LogicalRouteStep, LogicalLotUse>; first: boolean; txId: string; onOpen: (id: string) => void }) {
  const s = line.steps[0]
  const self = s.transaction_id === txId
  const dot = self ? 'bg-brand border-brand ring-4 ring-brand/20' : first ? 'bg-info border-info' : 'bg-background-card border-fg-subtle'
  return (
    <li className="relative pl-6 pb-3 last:pb-0 @lg:pl-0 @lg:pt-6 @lg:pb-0 @lg:pr-3 @lg:flex-1 @lg:min-w-32
      before:absolute before:bg-border before:left-[7px] before:top-4 before:bottom-0 before:w-0.5 last:before:hidden
      @lg:before:left-3 @lg:before:right-0 @lg:before:top-[7px] @lg:before:bottom-auto @lg:before:h-0.5 @lg:before:w-auto">
      <span aria-hidden="true" className={`absolute left-0.5 top-0.5 w-3.5 h-3.5 rounded-full border-2 ${dot}`} />
      <p className="text-[13px] font-semibold"><Who id={s.transaction_id} op={s.operation_type} at={s.timestamp} txId={txId} onOpen={onOpen} /></p>
      {self && <p className="text-xs text-fg-subtle">{fmtDate(s.timestamp).date}</p>}
      <p className="text-xs text-fg-subtle">{line.steps.map(stepText).join('; ')}</p>
      {line.uses.map(u => (
        <p key={u.role} className="text-xs text-fg-subtle">
          además, {roleOfUse(u)} <span className="mono">{formatAmount(u.quantity, 8)}</span>
          {showResult(u) && <> · <span className={`mono ${tone(u.gain_loss_eur!)}`}>{signedEur(u.gain_loss_eur)}</span></>}
        </p>
      ))}
    </li>
  )
}

function UseRow({ u, txId, onOpen }: { u: LogicalLotUse; txId: string; onOpen: (id: string) => void }) {
  const same = roleText(u.role, null).toLowerCase() === opMetaOf({ operation_type: u.operation_type, asset: u.tx_asset }).label.toLowerCase()
  const self = u.transaction_id === txId
  const label = opMetaOf({ operation_type: u.operation_type, asset: u.tx_asset }).label
  // «Esta operación» no dice cuál es: se añade su tipo; el papel, si es otro.
  const meta = [self ? label.toLowerCase() : null, same ? null : roleOfUse(u)].filter(Boolean).join(', ')
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2.5 items-center py-1.5 border-t border-border first:border-t-0 text-[13px]">
      <span aria-hidden="true" className={`w-2.5 h-2.5 rounded-full ${u.fiscal_event_type === 'NONE' ? 'fx-hatch' : 'bg-warning'}`} />
      <span className="min-w-0">
        <Who id={u.transaction_id} op={u.operation_type} at={u.timestamp} txId={txId} onOpen={onOpen} />
        <span className="text-xs text-fg-subtle">
          {meta && ` ${meta}`}{' · '}<span className="mono">{formatAmount(u.quantity, 8)}</span>
        </span>
      </span>
      <span className={`mono font-semibold text-right ${showResult(u) ? tone(u.gain_loss_eur!) : 'text-fg-subtle font-normal'}`}>
        {showResult(u) ? signedEur(u.gain_loss_eur) : 'Sin efecto'}
      </span>
    </li>
  )
}

function LotBar({ lot }: { lot: LogicalLot }) {
  const segs = lotSegments(lot)
  const shares = segmentShares(segs.map(s => s.quantity), 0.03)
  const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1)
  const description = segs.map(s => `${formatAmount(s.quantity, 8)} ${lower(s.label)}`).join(', ')
  return (
    <div>
      <div role="img" aria-label={`De ${formatAmount(lot.quantity, 8)} ${lot.asset}: ${description || 'sin datos'}`}
        className="flex h-4.5 gap-0.5 rounded-md overflow-hidden bg-overlay/5">
        {segs.map((s, i) => <span key={s.label} className={`h-full min-w-1.5 ${fill(s)}`} style={{ flexGrow: shares[i], flexBasis: 0 }} />)}
      </div>
      <ul aria-hidden="true" className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
        {segs.map(s => (
          <li key={s.label} className="inline-flex items-center gap-1.5">
            <span className={`w-3 h-3 rounded-sm ${fill(s)}`} />{s.label}: <span className="mono font-semibold text-fg">{formatAmount(s.quantity, 8)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-muted">
        <span>{usageText(lot)}</span>
        {lot.remaining > 1e-12 && <span className="mono">{usedPercentText(lot)}</span>}
      </p>
    </div>
  )
}

function SubHead({ icon: Icon, children }: { icon: typeof MapPin; children: ReactNode }) {
  return <h5 className="flex items-center gap-1.5 mb-1.5 text-xs font-semibold text-fg-muted"><Icon size={13} aria-hidden="true" />{children}</h5>
}

function LotCard({ lot, index, total, txId, onOpen }: { lot: LogicalLot; index: number; total: number; txId: string; onOpen: (id: string) => void }) {
  const lines = splitLotLines(lot.route, lot.uses)
  const fees = lines.uses.filter(u => u.role === 'comision_red')
  const others = lines.uses.filter(u => u.role !== 'comision_red')
  const wallets = [...new Set(lot.route.map(s => s.to_wallet))]
  const feeText = feeGroupText(fees, wallets, lot.asset)
  const inRoute = lines.route.some(l => l.uses.length > 0)
  const moved = lot.route.length > 1
  const touch = thisOperationText(lot, txId)
  // Un lote que abre esta operación es nuevo: azul, como en el resto del panel.
  const opens = lot.route.some(s => s.transaction_id === txId && s.kind === 'origen')
  const titleId = `lote-titulo-${lot.root_lot_id}`
  return (
    <li id={lotAnchor(lot.root_lot_id)} data-lot-ids={lot.lot_ids.join(' ')} tabIndex={-1} aria-labelledby={titleId}
      className="@container rounded-2xl border border-border bg-background-secondary px-4 py-3.5 scroll-mt-4 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
        <div className="flex-1 min-w-40">
          {total > 1 && <p className="text-xs text-fg-subtle">Lote {index + 1} de {total}</p>}
          <h4 id={titleId} className="text-[15px] font-semibold text-fg">{lotLifeTitle(lot.acquired_at, lot.origin.operation_type)}</h4>
        </div>
        {touch && (
          <span className={`inline-flex items-center h-6 px-2 rounded-md border text-xs font-medium mono ${opens ? 'border-info/40 bg-info/10 text-info-ink' : 'border-brand/45 bg-brand/12 text-brand-ink'}`}>{touch}</span>
        )}
        <span className="text-[15px] font-bold mono text-fg">{formatAmount(lot.quantity, 8)} {lot.asset}</span>
      </div>

      <div className="mt-3.5"><LotBar lot={lot} /></div>

      <div className="mt-3.5">
        <SubHead icon={MapPin}>Ahora en</SubHead>
        {lot.remaining_by_wallet.length > 0
          ? (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
              {lot.remaining_by_wallet.map((w, i) => (
                <li key={w.wallet_name} className="flex items-center gap-2 rounded-lg border border-border bg-background-card px-2.5 py-1.5">
                  <span aria-hidden="true" className={`w-2.5 h-6.5 rounded-sm shrink-0 ${SHADE[((i % 3) + 1) as 1 | 2 | 3]}`} />
                  <span className="min-w-0">
                    <span className="block text-xs text-fg-muted truncate">{w.wallet_name}</span>
                    <span className="block text-[13.5px] font-semibold mono text-fg">{formatAmount(w.quantity, 8)} {lot.asset}</span>
                  </span>
                </li>
              ))}
            </ul>
          )
          : <p className="rounded-lg border border-dashed border-border px-2.5 py-2 text-xs text-fg-subtle">No quedan unidades sin usar</p>}
      </div>

      <div className="mt-3.5">
        <SubHead icon={Route}>
          Recorrido
          <Tooltip label="Recorrido"><p>La compra y los traspasos entre tus wallets. Un traspaso no cambia la fecha ni el coste del lote.</p></Tooltip>
        </SubHead>
        <ol aria-label="Recorrido del lote" className="flex flex-col @lg:flex-row @lg:flex-wrap @lg:gap-y-3">
          {lines.route.map((l, i) => <Step key={l.steps[0].transaction_id} line={l} first={i === 0} txId={txId} onOpen={onOpen} />)}
        </ol>
      </div>

      <div className="mt-3.5">
        <SubHead icon={FileText}>Usos</SubHead>
        {others.length === 0 && !feeText && (
          <p className="text-xs text-fg-subtle">
            {inRoute ? 'Los de esta operación van en su paso del recorrido.' : moved ? 'Ninguno: un traspaso no usa el lote, solo lo cambia de sitio.' : 'Ninguno todavía.'}
          </p>
        )}
        {others.length > 0 && (
          <ol aria-label="Operaciones que han usado este lote">
            {others.map(u => <UseRow key={`${u.transaction_id}-${u.role}`} u={u} txId={txId} onOpen={onOpen} />)}
          </ol>
        )}
        {feeText && (
          <details className="group mt-1">
            <summary className="cursor-pointer inline-flex flex-wrap items-center gap-x-1.5 min-h-6 text-[13px] rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
              <ChevronDown size={14} aria-hidden="true" className="text-brand-ink transition-transform group-open:rotate-180" />
              <span className="text-fg">{feeText.summary}</span>
              {feeText.result !== null && <>{'·'}<span className={`mono font-semibold ${tone(feeText.result)}`}>{signedEur(feeText.result)}</span></>}
            </summary>
            <p className="mt-1 text-xs text-fg-subtle">{feeText.help}</p>
            <ol className="mt-1" aria-label="Comisiones de red pagadas con este lote">
              {fees.map(u => <UseRow key={u.transaction_id} u={u} txId={txId} onOpen={onOpen} />)}
            </ol>
          </details>
        )}
      </div>

      {!lot.consistent && (
        <Notice tipo="aviso" compact className="mt-3">
          Las cantidades no cuadran: adquirido {formatAmount(lot.quantity, 8)}, sin usar {formatAmount(lot.remaining, 8)} y usado {formatAmount(lot.used, 8)}. Revisa el activo en Fiscal.
        </Notice>
      )}
    </li>
  )
}

export function LotLife({ txId, lots, onOpen }: { txId: string; lots: readonly LogicalLot[]; onOpen: (id: string) => void }) {
  if (lots.length === 0) return null
  return (
    <ul className="space-y-3">
      {lots.map((l, i) => <LotCard key={l.root_lot_id} lot={l} index={i} total={lots.length} txId={txId} onOpen={onOpen} />)}
    </ul>
  )
}
