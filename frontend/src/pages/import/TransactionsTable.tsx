import { Eye, ChevronUp, ChevronDown } from 'lucide-react'
import { OP_META } from '../../constants/operations'
import { AccountChip } from './AccountChip'
import { ACCOUNT_COLORS } from './types'
import type { PreviewTransaction } from './types'
import { T } from '../../utils/colors'
import { cardClasses, tableHeadRowClasses, tableRowClasses } from '../../components/ui'
import { formatNumber } from '../../utils/format'

export function TransactionsTable({ newCount, newTxs, showTxTable, setShowTxTable, txPage, setTxPage, txPageSize }: {
  newCount: number
  newTxs: PreviewTransaction[]
  showTxTable: boolean
  setShowTxTable: (v: boolean) => void
  txPage: number
  setTxPage: (v: number) => void
  txPageSize: number
}) {
  const paginated  = newTxs.slice(txPage * txPageSize, (txPage + 1) * txPageSize)
  const totalPages = Math.ceil(newTxs.length / txPageSize)

  return (
    <div className={cardClasses('none')}>
      <button
        type="button"
        onClick={() => setShowTxTable(!showTxTable)}
        className="w-full flex items-center justify-between px-5 py-4 hover:bg-background-tertiary/50 transition-colors"
      >
        <div className="flex items-center gap-2">
          <Eye size={15} className="text-fg-subtle" />
          <span className="font-medium text-sm">Ver {newCount === 1 ? 'la operación nueva' : `las ${newCount} operaciones nuevas`}</span>
        </div>
        {showTxTable ? <ChevronUp size={14} className="text-fg-subtle" /> : <ChevronDown size={14} className="text-fg-subtle" />}
      </button>

      {showTxTable && (
        <div className="border-t border-border">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className={tableHeadRowClasses()}>
                  <th className="text-left px-4 py-2.5">Fecha</th>
                  <th className="text-left px-4 py-2.5">Cuenta</th>
                  <th className="text-left px-4 py-2.5">Tipo</th>
                  <th className="text-left px-4 py-2.5">Activo</th>
                  <th className="text-right px-4 py-2.5">Cantidad</th>
                  <th className="text-right px-4 py-2.5">Coste</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {paginated.map((tx, i) => {
                  const meta = OP_META[tx.operationType] ?? { label: tx.operationType, color: T.muted }
                  return (
                    <tr key={i} className={tableRowClasses()}>
                      <td className="px-4 py-2.5 text-fg-muted mono">
                        {new Date(tx.timestamp).toLocaleDateString('es-ES')}
                      </td>
                      <td className="px-4 py-2.5">
                        <AccountChip account={tx.account} colors={ACCOUNT_COLORS} />
                      </td>
                      <td className="px-4 py-2.5 font-medium" style={{ color: meta.color }}>
                        {meta.label}
                      </td>
                      <td className="px-4 py-2.5 mono font-medium">{tx.asset}</td>
                      <td className="px-4 py-2.5 text-right mono">{formatNumber(tx.amountNet, 4, 4)}</td>
                      <td className="px-4 py-2.5 text-right mono text-fg-muted">
                        {tx.costAmount ? `${formatNumber(tx.costAmount, 2, 2)} ${tx.costAsset}` : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-border">
              <button
                type="button"
                onClick={() => setTxPage(Math.max(0, txPage - 1))}
                disabled={txPage === 0}
                className="text-sm text-fg-subtle hover:text-fg disabled:opacity-30 transition-colors"
              >
                Anterior
              </button>
              <span className="text-sm text-fg-subtle">{txPage + 1} / {totalPages}</span>
              <button
                type="button"
                onClick={() => setTxPage(Math.min(totalPages - 1, txPage + 1))}
                disabled={txPage === totalPages - 1}
                className="text-sm text-fg-subtle hover:text-fg disabled:opacity-30 transition-colors"
              >
                Siguiente
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
