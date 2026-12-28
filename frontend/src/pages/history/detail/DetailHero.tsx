import { ArrowRight, Equal, Layers, Sparkles, TrendingDown, TrendingUp, Wallet, Zap } from 'lucide-react'
import type { TransactionDetail } from '../../../api/portfolio'
import { Tooltip } from '../../../components/ui'
import { formatMoney, type Currency } from '../../../utils/format'
import { calcEurValue, toDisplayAmount, valuationHint } from '../helpers'
import { accountLabel, explainOperation } from './explainOperation'
import { operationFigures, type Figure } from './operationFigures'
import { operationSummary, type Verdict } from './operationSummary'
import { UnitBar } from './UnitBar'
import { unitBars } from './unitBarModel'

// Cabecera del detalle (#556): la ruta de wallets en chips, una cifra
// protagonista según el tipo (veredicto), la frase que explica qué pasó, las
// cifras que aplican con su ayuda y la barra de unidades. Lo fiscal, en euros.

const VERDICT_STYLE: Record<Verdict['tone'], { box: string; icon: string; value: string }> = {
  positive: { box: 'border-positive/35 from-positive/12', icon: 'bg-positive/15 text-positive-ink', value: 'text-positive-ink' },
  negative: { box: 'border-negative/35 from-negative/12', icon: 'bg-negative/15 text-negative-ink', value: 'text-negative-ink' },
  info: { box: 'border-info/35 from-info/12', icon: 'bg-info/15 text-info-ink', value: 'text-fg' },
  neutral: { box: 'border-border from-overlay/5', icon: 'bg-overlay/8 text-fg-muted', value: 'text-fg' },
}
const VERDICT_ICON = { gain: TrendingUp, loss: TrendingDown, neutral: Equal, lot: Layers, income: Sparkles } as const
const SR_TONE: Partial<Record<Verdict['tone'], string>> = { positive: ' (ganancia)', negative: ' (pérdida)' }

function WalletChip({ name, account }: { name: string; account?: string | null }) {
  const extra = account ? accountLabel(name, account) : null
  return (
    <span className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-border bg-overlay/5 text-[13px] font-medium text-fg">
      <Wallet size={14} aria-hidden="true" className="text-fg-subtle" />{name}
      {extra && <span className="text-fg-muted font-normal">· {extra}</span>}
    </span>
  )
}

function VerdictCard({ v }: { v: Verdict }) {
  const s = VERDICT_STYLE[v.tone]
  const Icon = VERDICT_ICON[v.icon]
  return (
    <div className={`flex items-center gap-3.5 rounded-2xl border bg-linear-to-br to-transparent to-70% px-4 py-3.5 ${s.box}`}>
      <span className={`grid place-items-center w-11 h-11 rounded-xl shrink-0 ${s.icon}`} aria-hidden="true"><Icon size={20} /></span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-[13px] text-fg-muted">
          {v.eyebrow}
          {v.help && <Tooltip label={v.eyebrow} triggerLabel={`Cómo se calcula: ${v.eyebrow.toLowerCase()}`}><p>{v.help}</p></Tooltip>}
        </p>
        <p className={`font-bold mono leading-tight ${v.isText ? 'text-lg' : 'text-2xl'} ${s.value}`}>
          {v.value}{SR_TONE[v.tone] && !v.isText && <span className="sr-only">{SR_TONE[v.tone]}</span>}
        </p>
        {v.chips.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {v.chips.map(c => (
              <li key={c.text} className={`inline-flex items-center gap-1 h-6.5 px-2 rounded-lg border text-xs font-medium ${c.tone === 'tax' ? 'border-warning/40 bg-warning/10 text-warning-ink' : 'border-border bg-overlay/5 text-fg'}`}>
                {c.tone === 'tax' && <Zap size={12} aria-hidden="true" />}<span className="mono">{c.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function Tile({ f }: { f: Figure }) {
  return (
    <div className="rounded-xl border border-border bg-background-secondary px-3 py-2.5 min-w-0">
      <dt className="flex items-center justify-between gap-1 text-[13px] text-fg-subtle">
        {f.label}<Tooltip label={f.label} triggerLabel={`Qué es ${f.label.toLowerCase()}`}><p>{f.tip}</p></Tooltip>
      </dt>
      <dd className="mt-0.5">
        <span className="block text-[17px] font-bold mono text-fg break-words">{f.value}</span>
        {f.note && <span className="block text-xs text-fg-subtle">{f.note}</span>}
      </dd>
    </div>
  )
}

export function DetailHero({ data, currency }: { data: TransactionDetail; currency: Currency }) {
  const tx = data.transaction
  const value = toDisplayAmount(calcEurValue(tx), tx, currency)
  const hint = valuationHint(tx.value_source)
  const figures = operationFigures(data)
  const { verdict, tiles } = operationSummary(figures)
  const years = data.fiscal_years.length ? { ...verdict, chips: [...verdict.chips, { text: `Fiscal ${data.fiscal_years.join(', ')}`, tone: 'plain' as const }] } : verdict
  const repay = tx.operation_type === 'MARGIN_REPAY'
  const valueTile: Figure | null = figures.kind === 'rendimiento' ? null : {
    key: 'importe', label: repay ? 'Total devuelto' : 'Valor de la operación',
    value: value === null ? 'Sin dato' : `${tx.value_source === 'estimado' ? '≈ ' : ''}${formatMoney(value, currency)}`,
    note: hint ?? undefined,
    tip: repay
      ? 'Lo que vale todo lo devuelto, principal e intereses, en la moneda de la pantalla. Solo los intereses tienen efecto fiscal: su valor y su resultado están en las cifras y en el cálculo fiscal, siempre en euros.'
      : 'Lo que vale la operación en la moneda de la pantalla. Lo fiscal va siempre en euros, como en Fiscal.',
  }
  const all = valueTile ? [valueTile, ...tiles] : tiles
  const bars = unitBars(data.fifo)
  return (
    <section aria-label="Resumen de la operación" className="px-5 pt-4 pb-5 space-y-4">
      <p className="flex flex-wrap items-center gap-1.5">
        <span className="sr-only">Ruta de wallets: </span>
        <WalletChip name={tx.wallet_name} account={tx.account} />
        {tx.destination_wallet_name && (
          <>
            <ArrowRight size={14} aria-hidden="true" className="text-fg-subtle" />
            <span className="sr-only">a</span>
            <WalletChip name={tx.destination_wallet_name} />
          </>
        )}
      </p>
      <VerdictCard v={years} />
      <p className="text-sm text-fg-muted">{explainOperation(tx)}</p>
      {all.length > 0 && (
        <div role="group" aria-label="Cifras de la operación">
          <dl className="grid grid-cols-2 @lg:grid-cols-3 gap-2.5">
            {all.map(f => <Tile key={f.key + f.label} f={f} />)}
          </dl>
        </div>
      )}
      {bars.map(b => <UnitBar key={b.asset + b.title} model={b} />)}
    </section>
  )
}
