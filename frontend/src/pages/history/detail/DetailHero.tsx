import { ArrowRight } from 'lucide-react'
import type { TransactionDetail } from '../../../api/portfolio'
import { StatStrip, TextTooltip, type StatStripCell } from '../../../components/ui'
import { formatAmount, formatMoney, type Currency } from '../../../utils/format'
import { calcEurValue, flowSign, toDisplayAmount, valuationHint } from '../helpers'
import { FeeCell } from '../FeeCell'
import { accountLabel, explainOperation, quantity } from './explainOperation'
import { preciseEur, signedEur } from './fifoText'
import { fiscalTotals } from './fiscalBreakdown'

// Cabecera del detalle (#556): la cifra grande, la ruta de wallets (la cuenta
// solo si es distinta de la wallet), la frase que explica qué pasó y la tira
// con importe, coste, resultado y comisión. Lo fiscal, en euros como Fiscal.

const BUYS = new Set(['BUY', 'BUY_FIAT', 'BUY_CRYPTO'])

function Wallet({ name, account }: { name: string; account?: string | null }) {
  const extra = account ? accountLabel(name, account) : null
  return <span className="text-fg font-medium">{name}{extra && <span className="text-fg-subtle font-normal"> · {extra}</span>}</span>
}

export function DetailHero({ data, currency }: { data: TransactionDetail; currency: Currency }) {
  const tx = data.transaction
  const value = toDisplayAmount(calcEurValue(tx), tx, currency)
  const hint = valuationHint(tx.value_source)
  const totals = fiscalTotals(data.fiscal)
  const cost = totals
    ? { value: preciseEur(totals.acquisition + totals.acquisitionFees), sub: 'Valor de adquisición' }
    : BUYS.has(tx.operation_type) && tx.cost_asset && tx.cost_amount
      ? { value: quantity(tx.cost_amount, tx.cost_asset), sub: 'Lo que entregaste' }
      : { value: '—', sub: undefined }
  const cells: StatStripCell[] = [
    { key: 'importe', label: 'Importe', value: `${flowSign(tx.operation_type)}${formatAmount(tx.amount_net, 8)} ${tx.asset}` },
    { key: 'coste', label: 'Coste', value: cost.value, sub: cost.sub },
    totals
      ? { key: 'resultado', label: 'Resultado', value: signedEur(totals.result), tone: totals.result >= 0.005 ? 'positive' : totals.result <= -0.005 ? 'negative' : undefined, sub: 'Ganancia o pérdida' }
      : { key: 'resultado', label: 'Resultado', value: 'Sin efecto', sub: 'No hay ganancia ni pérdida' },
    { key: 'comision', label: 'Comisión', value: <FeeCell tx={tx} currency={currency} /> },
  ]
  return (
    <section aria-label="Resumen de la operación" className="px-5 pt-1 pb-4 space-y-3">
      <div>
        <p className="text-[11px] text-fg-subtle uppercase tracking-widest">Valor de la operación</p>
        <p className="text-2xl font-bold mono tabular-nums text-fg">
          <TextTooltip label="Importe estimado" tip={hint}>{value === null ? '—' : `${tx.value_source === 'estimado' ? '≈ ' : ''}${formatMoney(value, currency)}`}
            {hint && <span className="sr-only"> ({hint})</span>}</TextTooltip>
        </p>
      </div>
      <p className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="sr-only">Ruta de wallets: </span>
        <Wallet name={tx.wallet_name} account={tx.account} />
        {tx.destination_wallet_name && (
          <>
            <ArrowRight size={12} aria-hidden="true" className="text-fg-subtle" />
            <span className="sr-only">a</span>
            <Wallet name={tx.destination_wallet_name} />
          </>
        )}
      </p>
      <p className="text-sm text-fg-muted">{explainOperation(tx)}</p>
      <StatStrip cells={cells} label="Cifras de la operación" columnas={2} />
    </section>
  )
}
