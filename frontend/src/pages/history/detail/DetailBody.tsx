import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { TransactionDetail } from '../../../api/portfolio'
import { formatAmount, type Currency } from '../../../utils/format'
import { fmtDate, formatPriceLine } from '../helpers'
import { GroupedFeesDetail } from '../GroupedFeesDetail'
import { DetailHero } from './DetailHero'
import { FifoFlow } from './FifoFlow'
import { FifoHelp } from './FifoHelp'
import { FiscalBreakdown } from './FiscalBreakdown'
import { ImportEditsSection } from './ImportEditsSection'
import { LotLife } from './LotLife'
import { TechnicalData } from './TechnicalData'
import { fiscalLink, portfolioLink } from './detailLinks'

// Contenido del panel de detalle (#373, rediseñado en #556): cabecera con la
// cifra, la ruta, la frase y la tira; datos de la operación; diagrama de flujo
// FIFO; cálculo fiscal desglosado; vida de los lotes; ayuda del FIFO; enlaces
// y, plegados, los datos técnicos. Sin estado ni efectos, para poder probarlo
// con render estático.

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="px-5 py-4 border-t border-border">
      <h3 className="text-[11px] text-fg-subtle uppercase tracking-widest font-semibold mb-2">{title}</h3>
      {children}
    </section>
  )
}

export function DetailBody({ data, currency, onOpen, walletName = () => undefined, onRestore = () => {}, restoring = false }: {
  data: TransactionDetail
  currency: Currency
  /** Abre otra transacción en el mismo panel (operaciones relacionadas). */
  onOpen: (id: string) => void
  /** Nombre de una wallet por su id, para las diferencias de una editada (#378). */
  walletName?: (id: string) => string | undefined
  /** Restaura los valores importados de una editada (#378). */
  onRestore?: (id: string) => void
  restoring?: boolean
}) {
  const tx = data.transaction
  const priceLine = formatPriceLine(tx)
  const hasExtra = !!(priceLine || tx.linked_tx_id || tx.notes || tx.grouped_fees.length > 0 || tx.fee_parent_id)
  const fiscal = data.fiscal
  return (
    <>
      <DetailHero data={data} currency={currency} />
      {hasExtra && (
        <Section title="Datos de la operación">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            {priceLine && <div><dt className="text-fg-subtle">Precio unitario</dt><dd className="mono text-fg">{priceLine}</dd></div>}
            {tx.linked_tx_id && (
              <div className="col-span-2"><dt className="text-fg-subtle">{tx.operation_type === 'STAKING_UNLOCK' ? 'Bloqueo de staking vinculado' : 'Desbloqueo de staking vinculado'}</dt>
                <dd><button type="button" onClick={() => onOpen(tx.linked_tx_id!)}
                  className="text-left text-brand-ink hover:underline rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
                  {tx.linked_tx_timestamp ? `${fmtDate(tx.linked_tx_timestamp).date} · ` : ''}{tx.linked_tx_amount ? formatAmount(tx.linked_tx_amount, 6) : ''} {tx.linked_tx_asset}
                </button></dd></div>
            )}
            {tx.notes && <div className="col-span-2"><dt className="text-fg-subtle">Notas</dt><dd className="text-fg-muted whitespace-pre-wrap">{tx.notes}</dd></div>}
            <GroupedFeesDetail tx={tx} currency={currency} onOpen={onOpen} />
          </dl>
        </Section>
      )}
      {tx.original_import && (
        <Section title="Editada a mano">
          <ImportEditsSection tx={tx} walletName={walletName} onRestore={onRestore} restoring={restoring} />
        </Section>
      )}
      <Section title="Flujo FIFO (EUR, como Fiscal)">
        <div className="space-y-3">
          <FifoFlow tx={tx} fifo={data.fifo} lots={data.lots} onOpen={onOpen} />
          <FifoHelp tx={tx} />
        </div>
      </Section>
      {fiscal.length > 0 && <Section title="Cálculo fiscal"><FiscalBreakdown rows={fiscal} fifoResult={data.fifo.totals.gain_loss_eur} /></Section>}
      {data.lots.length > 0 && <Section title={data.lots.length === 1 ? 'Vida del lote' : 'Vida de los lotes'}><LotLife txId={tx.id} lots={data.lots} onOpen={onOpen} /></Section>}
      <Section title="Ver también">
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {data.fiscal_years.map(y => (
            <li key={y}><Link to={fiscalLink(y)} className="text-brand-ink hover:underline">Fiscal {y}</Link></li>
          ))}
          <li><Link to={portfolioLink(tx.asset)} className="text-brand-ink hover:underline">{tx.asset} en Portfolio</Link></li>
        </ul>
      </Section>
      <Section title="Datos técnicos"><TechnicalData data={data} /></Section>
    </>
  )
}
