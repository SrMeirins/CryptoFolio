import { ArrowRight } from 'lucide-react'
import type { TransactionDetail } from '../../../api/portfolio'
import { TextTooltip } from '../../../components/ui'
import { formatMoney, type Currency } from '../../../utils/format'
import { calcEurValue, toDisplayAmount, valuationHint } from '../helpers'
import { accountLabel, explainOperation } from './explainOperation'
import { operationFigures } from './operationFigures'
import { OperationFiguresView } from './OperationFiguresView'

// Cabecera del detalle (#556): la cifra grande, la ruta de wallets (la cuenta
// solo si es distinta de la wallet), la frase que explica qué pasó y las
// cifras con su ayuda y su relación. Lo fiscal, en euros como Fiscal.

function Wallet({ name, account }: { name: string; account?: string | null }) {
  const extra = account ? accountLabel(name, account) : null
  return <span className="text-fg font-medium">{name}{extra && <span className="text-fg-subtle font-normal"> · {extra}</span>}</span>
}

export function DetailHero({ data, currency }: { data: TransactionDetail; currency: Currency }) {
  const tx = data.transaction
  const value = toDisplayAmount(calcEurValue(tx), tx, currency)
  const hint = valuationHint(tx.value_source)
  const figures = operationFigures(data)
  return (
    <section aria-label="Resumen de la operación" className="px-5 pt-1 pb-4 space-y-3">
      <div>
        <p className="text-[11px] text-fg-subtle uppercase tracking-widest">Valor de la operación</p>
        <p className="text-2xl font-bold mono tabular-nums text-fg">
          <TextTooltip label="Importe estimado" tip={hint}>{value === null ? 'Sin dato' : `${tx.value_source === 'estimado' ? '≈ ' : ''}${formatMoney(value, currency)}`}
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
      <OperationFiguresView model={figures} />
    </section>
  )
}
