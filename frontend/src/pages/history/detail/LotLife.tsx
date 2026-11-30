import type { LogicalLot, LogicalLotUse, LogicalRouteStep } from '../../../api/portfolio'
import { Notice } from '../../../components/ui'
import { formatAmount } from '../../../utils/format'
import { lotAnchor } from './fifoFlow'
import { roleText, signedEur } from './fifoText'
import { feeGroupText, lotLifeTitle, usageText, usedPercentText, usedShare, whereText } from './lotLifeText'
import { OpLink } from './OpLink'

// Vida del lote (#556): un lote lógico por compra original. Los lotes que el
// motor FIFO abre al traspasar o reubicar se funden en él: el recorrido dice
// por dónde ha pasado, «Ahora en» dónde siguen sus unidades sin usar, y lo
// usado cuenta solo los usos de verdad (venta, permuta, pago de comisión,
// comisión de red…). Un traspaso no usa el lote: solo lo cambia de sitio.

const tone = (v: number) => (Math.abs(v) < 0.005 ? 'text-fg-muted' : v > 0 ? 'text-positive' : 'text-negative')

function Step({ s, txId, onOpen }: { s: LogicalRouteStep; txId: string; onOpen: (id: string) => void }) {
  const what = s.kind === 'origen' ? `abre el lote en ${s.to_wallet}`
    : s.kind === 'traspaso' ? `traspasa ${formatAmount(s.quantity, 8)}${s.from_wallet ? ` de ${s.from_wallet}` : ''} a ${s.to_wallet}`
      : `reubica ${formatAmount(s.quantity, 8)}${s.from_wallet ? ` de ${s.from_wallet}` : ''} a ${s.to_wallet} (FIFO global)`
  return (
    <li>
      {s.transaction_id === txId
        ? <span className="text-fg font-medium">Esta operación</span>
        : <OpLink id={s.transaction_id} op={s.operation_type} at={s.timestamp} onOpen={onOpen} />}
      <span className="text-fg-subtle"> · {what}</span>
    </li>
  )
}

function UseLine({ u, txId, onOpen }: { u: LogicalLotUse; txId: string; onOpen: (id: string) => void }) {
  return (
    <li className="flex flex-wrap justify-between gap-x-2">
      <span>
        {u.transaction_id === txId
          ? <span className="text-fg font-medium">Esta operación</span>
          : <OpLink id={u.transaction_id} op={u.operation_type} at={u.timestamp} onOpen={onOpen} />}
        <span className="text-fg-subtle"> · {roleText(u.role, u.destination_name, true, { operation_type: u.operation_type, asset: u.tx_asset })}{u.fiscal_event_type === 'NONE' ? ', sin efecto fiscal' : ''}</span>
      </span>
      <span className="mono text-fg-subtle">
        {formatAmount(u.quantity, 8)}
        {u.fiscal_event_type !== 'NONE' && u.gain_loss_eur != null && <> · <span className={tone(u.gain_loss_eur)}>{signedEur(u.gain_loss_eur)}</span></>}
      </span>
    </li>
  )
}

function LotCard({ lot, txId, onOpen }: { lot: LogicalLot; txId: string; onOpen: (id: string) => void }) {
  const fees = lot.uses.filter(u => u.role === 'comision_red')
  const others = lot.uses.filter(u => u.role !== 'comision_red')
  const wallets = [...new Set(lot.route.map(s => s.to_wallet))]
  const feeText = feeGroupText(fees, wallets, lot.asset)
  const where = whereText(lot)
  const used = usedShare(lot)
  return (
    <li id={lotAnchor(lot.root_lot_id)} data-lot-ids={lot.lot_ids.join(' ')} tabIndex={-1}
      className="rounded-lg border border-border px-3 py-2 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
      <div className="flex justify-between gap-2">
        <span className="text-fg font-medium">{lotLifeTitle(lot.acquired_at, lot.origin.operation_type)}</span>
        <span className="mono text-fg-muted shrink-0">{formatAmount(lot.quantity, 8)} {lot.asset}</span>
      </div>
      <p className="text-fg-subtle">{where ? `Ahora en: ${where}` : 'No quedan unidades sin usar'}</p>

      <h5 className="mt-1.5 text-fg-muted font-medium">Recorrido</h5>
      <ol className="mt-0.5 space-y-0.5 border-l border-border pl-2" aria-label="Recorrido del lote">
        {lot.route.map(s => <Step key={`${s.transaction_id}-${s.kind}-${s.to_wallet}`} s={s} txId={txId} onOpen={onOpen} />)}
      </ol>

      <h5 className="mt-1.5 text-fg-muted font-medium">Usos</h5>
      {others.length === 0 && !feeText && <p className="text-fg-subtle">Ninguno: un traspaso no usa el lote, solo lo cambia de sitio.</p>}
      {others.length > 0 && (
        <ol className="mt-0.5 space-y-0.5 border-l border-border pl-2" aria-label="Operaciones que han usado este lote">
          {others.map(u => <UseLine key={`${u.transaction_id}-${u.role}`} u={u} txId={txId} onOpen={onOpen} />)}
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
            {fees.map(u => <UseLine key={u.transaction_id} u={u} txId={txId} onOpen={onOpen} />)}
          </ol>
        </details>
      )}

      <div className="mt-1.5">
        <div className="flex justify-between gap-2 text-fg-subtle">
          <span>{usageText(lot)}</span>
          <span className="mono">{usedPercentText(lot)}</span>
        </div>
        <div className="mt-1 h-1 rounded-full bg-overlay/10 overflow-hidden" aria-hidden="true">
          <div className="h-full rounded-full bg-brand-solid" style={{ width: `${used * 100}%` }} />
        </div>
      </div>
      {!lot.consistent && (
        <Notice tipo="aviso" compact className="mt-1.5">
          Las cantidades no cuadran: adquirido {formatAmount(lot.quantity, 8)}, sin usar {formatAmount(lot.remaining, 8)} y usado {formatAmount(lot.used, 8)}. Puede ser redondeo; si la diferencia es mayor, revisa el activo en Fiscal.
        </Notice>
      )}
    </li>
  )
}

export function LotLife({ txId, lots, onOpen }: { txId: string; lots: readonly LogicalLot[]; onOpen: (id: string) => void }) {
  if (lots.length === 0) return null
  return (
    <ul className="space-y-2 text-xs">
      {lots.map(l => <LotCard key={l.root_lot_id} lot={l} txId={txId} onOpen={onOpen} />)}
    </ul>
  )
}
