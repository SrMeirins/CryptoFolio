import { useId, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BarChart3, ExternalLink, FileText, Info, Layers, PenLine, Receipt, Workflow, type LucideIcon } from 'lucide-react'
import type { TransactionDetail } from '../../../api/portfolio'
import { formatAmount, type Currency } from '../../../utils/format'
import { fmtDate, formatPriceLine } from '../helpers'
import { GroupedFeesDetail } from '../GroupedFeesDetail'
import { Notice, Tooltip } from '../../../components/ui'
import { AsignarDestino } from './AsignarDestino'
import { DetailHero } from './DetailHero'
import { FifoFlow } from './FifoFlow'
import { fifoHelp } from './fifoHelp'
import { FiscalBreakdown } from './FiscalBreakdown'
import { ImportEditsSection } from './ImportEditsSection'
import { LotLife } from './LotLife'
import { TechnicalData } from './TechnicalData'
import { OpLink } from './OpLink'
import { fiscalLink, portfolioLink } from './detailLinks'
import { traspasoVinculo } from './traspasoVinculo'

// Contenido del panel de detalle (#373, rediseñado en #556): cabecera con la
// cifra protagonista, las cifras y la barra de unidades; datos de la
// operación; diagrama de flujo FIFO; cálculo fiscal en cascada; vida de los
// lotes; enlaces y, plegados, los datos técnicos. Cada sección lleva icono,
// título legible y, si hace falta, su ayuda «?» en lugar de párrafos. Sin
// estado propio, para poder probarlo con render estático.

function Section({ title, icon: Icon, caption, help, children }: {
  title: string; icon: LucideIcon; caption?: string
  /** Ayuda de la sección: va en el «?» del título. */
  help?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="px-5 py-5 border-t border-border">
      <div className="flex items-center gap-2 mb-3">
        <span aria-hidden="true" className="grid place-items-center w-6.5 h-6.5 rounded-lg bg-overlay/6 text-fg-muted"><Icon size={15} /></span>
        <h3 id={id} className="text-sm font-semibold text-fg">{title}</h3>
        {caption && <span className="text-xs text-fg-subtle">{caption}</span>}
        {help && <span className="ml-auto"><Tooltip label={title} triggerLabel={`Ayuda: ${title}`}>{help}</Tooltip></span>}
      </div>
      {children}
    </section>
  )
}

const linkChip = 'inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-border bg-overlay/5 text-[13px] font-medium text-brand-ink hover:bg-brand/10 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand'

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
  const vinculo = traspasoVinculo(data.traspaso)
  const hasExtra = !!(vinculo || priceLine || tx.linked_tx_id || tx.notes || tx.grouped_fees.length > 0 || tx.fee_parent_id)
  const fiscal = data.fiscal
  return (
    <div className="@container">
      <DetailHero data={data} currency={currency} />
      {/* Retiro sin destino (#724): el aviso de la campana enlaza aquí. */}
      {tx.operation_type === 'WITHDRAW' && tx.destination_pending && <AsignarDestino txId={tx.id} />}
      {/* Valorada sin precio (#706): el aviso de Fiscal enlaza aquí. */}
      {(data.sin_precio?.length ?? 0) > 0 && (
        <Notice tipo="aviso" compact className="mx-5 mb-3">
          Sin precio de mercado de <span className="mono font-semibold text-fg">{data.sin_precio!.join(', ')}</span>: esa parte se ha valorado a 0 € y sus cifras son provisionales.
          Cuando haya conexión, recalcula el FIFO o indica el precio en la operación.
        </Notice>
      )}
      {/* Lotes insuficientes (#709): los avisos de Fiscal y de la campana enlazan aquí. */}
      {data.lotes_insuficientes?.map(d => {
        // Parte sin efecto en Fiscal junto a otra que sí lo tiene (#847): el
        // principal de una devolución de margen frente a sus intereses.
        const sinEfecto = d.sin_efecto ?? 0
        const mixto = sinEfecto > 0 && sinEfecto < d.missing
        const parte = mixto ? 'El resto' : 'Esa parte'
        return (
          <Notice key={d.asset} tipo="aviso" compact className="mx-5 mb-3">
            Lotes insuficientes: faltan <span className="mono font-semibold text-fg">{formatAmount(d.missing, 8)} {d.asset}</span> en tu historial
            {mixto ? <> ({formatAmount(sinEfecto, 8)} {tx.operation_type === 'MARGIN_REPAY' ? 'del principal, ' : ''}sin efecto en Fiscal).</> : '.'}
            {d.coste_cero ? ` ${parte} se ha computado con coste 0.` : ''}
            {d.sin_computar && <> {parte} no se ha computado: puedes elegir que compute con coste 0 en{' '}
              <Link to="/settings?tab=fiscal" className="text-brand-ink underline underline-offset-2 hover:no-underline rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">Ajustes, sección Fiscal</Link>.</>}
            {' '}Suele faltar importar operaciones anteriores o de otra wallet.
          </Notice>
        )
      })}
      {hasExtra && (
        <Section title="Datos de la operación" icon={Info}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
            {priceLine && <div><dt className="text-fg-subtle">Precio unitario</dt><dd className="mono text-fg">{priceLine}</dd></div>}
            {vinculo && (
              <div className="col-span-2"><dt className="text-fg-subtle">{vinculo.titulo}</dt>
                <dd><OpLink id={vinculo.con.id} op={vinculo.con.operation_type} at={vinculo.con.timestamp} onOpen={onOpen} />
                  <span className="text-fg-muted"> · {vinculo.detalle}</span></dd></div>
            )}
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
        <Section title="Editada a mano" icon={PenLine}>
          <ImportEditsSection tx={tx} walletName={walletName} onRestore={onRestore} restoring={restoring} />
        </Section>
      )}
      <Section title="Flujo FIFO" icon={Workflow} caption="en euros, como Fiscal"
        help={<>{fifoHelp(tx).map(p => <p key={p}>{p}</p>)}</>}>
        <FifoFlow tx={tx} fifo={data.fifo} lots={data.lots} />
      </Section>
      {fiscal.length > 0 && (
        <Section title="Cálculo fiscal" icon={Receipt} caption={data.fiscal_years.length ? `ejercicio ${data.fiscal_years.join(', ')}` : undefined}
          help={<p>Como lo pide la Renta: valor de transmisión, menos sus gastos, menos el valor de adquisición y sus gastos. Las cifras son las de Fiscal, en euros.</p>}>
          <FiscalBreakdown tx={tx} rows={fiscal} fifoResult={data.fifo.totals.gain_loss_eur} />
        </Section>
      )}
      {data.lots.length > 0 && (
        <Section title="Vida del lote" icon={Layers} caption={data.lots.length === 1 ? '1 lote' : `${data.lots.length} lotes`}
          help={<p>Una tarjeta por compra original, aunque sus unidades estén repartidas entre wallets: en qué se ha usado y dónde está lo que queda.</p>}>
          <LotLife txId={tx.id} lots={data.lots} onOpen={onOpen} />
        </Section>
      )}
      <Section title="Ver también" icon={ExternalLink}>
        <ul className="flex flex-wrap gap-2">
          {data.fiscal_years.map(y => (
            <li key={y}><Link to={fiscalLink(y)} className={linkChip}><Receipt size={14} aria-hidden="true" />Fiscal {y}</Link></li>
          ))}
          <li><Link to={portfolioLink(tx.asset)} className={linkChip}><BarChart3 size={14} aria-hidden="true" />{tx.asset} en Portfolio</Link></li>
        </ul>
      </Section>
      <Section title="Datos técnicos" icon={FileText}><TechnicalData data={data} /></Section>
    </div>
  )
}
