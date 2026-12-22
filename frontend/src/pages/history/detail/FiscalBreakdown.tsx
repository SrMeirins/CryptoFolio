import type { FiscalBreakdownRow, Transaction } from '../../../api/portfolio'
import { ChevronDown } from 'lucide-react'
import { Notice } from '../../../components/ui'
import { formatAmount } from '../../../utils/format'
import { fmtDate } from '../helpers'
import { preciseEur, signedEur } from './fifoText'
import { blockTitle, breakdownMatches, byAssetGroups, fiscalTotals, roundingDiffers, type FiscalTotals } from './fiscalBreakdownModel'
import { waterfall } from './waterfall'

// Cálculo fiscal desglosado del detalle (#556), como lo pide la Renta y en
// cascada: valor de transmisión, menos sus gastos, menos el valor de
// adquisición y sus gastos, da el resultado. Las cifras son las de Fiscal, en
// euros. Una comisión pagada en otro activo (BNB) es su propia transmisión:
// un bloque por activo y el total de la operación. Con varios lotes, el
// desglose por lote va plegado.

const BAR = { transmision: 'bg-fg-muted/75', gastos_transmision: 'bg-negative/55', adquisicion: 'bg-fg-subtle/45', gastos_adquisicion: 'bg-negative/55' } as const
const tone = (v: number) => (Math.abs(v) < 0.005 ? 'text-fg' : v > 0 ? 'text-positive-ink' : 'text-negative-ink')

function Cascade({ t }: { t: FiscalTotals }) {
  const w = waterfall(t)
  return (
    <dl className="grid grid-cols-[minmax(0,1fr)_auto] @md:grid-cols-[minmax(9.5rem,1.1fr)_1.4fr_auto] gap-x-3 gap-y-1.5 items-center text-[13px]">
      {w.bars.map(b => (
        <div key={b.key} className="contents">
          <dt className="flex items-center gap-1.5 text-fg-muted">
            <span aria-hidden="true" className="w-3 text-center text-fg-subtle font-semibold">{b.minus ? '−' : ''}</span>
            {b.label}{b.minus && <span className="sr-only"> (se resta)</span>}
          </dt>
          <dd aria-hidden="true" className="relative h-3 rounded bg-overlay/5 hidden @md:block">
            {b.amount > 0 && <span className={`absolute inset-y-0 rounded-sm min-w-0.5 ${BAR[b.key]}`} style={{ left: `${b.left}%`, width: `${b.width}%` }} />}
          </dd>
          <dd className={`mono text-right font-semibold ${b.amount === 0 ? 'text-fg-subtle font-normal' : 'text-fg'}`}>{preciseEur(b.amount)}</dd>
        </div>
      ))}
      <div className="contents">
        <dt className="flex items-center gap-1.5 pt-2 border-t border-border font-semibold text-fg">
          <span aria-hidden="true" className="w-3 text-center text-fg-subtle">=</span>Resultado
        </dt>
        <dd aria-hidden="true" className="relative h-3 mt-2 rounded bg-overlay/5 hidden @md:block">
          {Math.abs(t.result) >= 0.005 && <span className={`absolute inset-y-0 rounded-sm min-w-0.5 ${t.result >= 0 ? 'bg-positive' : 'bg-negative'}`} style={{ left: `${w.result.left}%`, width: `${w.result.width}%` }} />}
        </dd>
        <dd className={`mono text-right font-bold pt-2 border-t border-border ${tone(t.result)}`}>
          {signedEur(t.result)}{Math.abs(t.result) >= 0.005 && <span className="sr-only">{t.result > 0 ? ' (ganancia)' : ' (pérdida)'}</span>}
        </dd>
      </div>
    </dl>
  )
}

function ByLot({ rows }: { rows: readonly FiscalBreakdownRow[] }) {
  return (
    <details className="group mt-3">
      <summary className="cursor-pointer inline-flex items-center gap-1 min-h-6 text-[13px] text-brand-ink rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
        <ChevronDown size={14} aria-hidden="true" className="transition-transform group-open:rotate-180" />
        Ver por lote ({rows.length})
      </summary>
      {/* Desplazable en móvil: enfocable para recorrerla con el teclado. */}
      <div role="region" aria-label="Resultado por lote" tabIndex={0} className="mt-2 overflow-x-auto rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
        <table className="w-full text-xs">
          <caption className="sr-only">Resultado por lote</caption>
          <thead>
            <tr className="text-fg-subtle">
              <th scope="col" className="text-left font-medium py-1.5 pr-2">Adquirido</th>
              <th scope="col" className="text-right font-medium py-1.5 px-2">Cantidad</th>
              <th scope="col" className="text-right font-medium py-1.5 px-2">Transmisión</th>
              <th scope="col" className="text-right font-medium py-1.5 px-2">Adquisición</th>
              <th scope="col" className="text-right font-medium py-1.5 pl-2">Resultado</th>
            </tr>
          </thead>
          <tbody className="mono">
            {rows.map(r => (
              <tr key={r.consumption_id} className="border-t border-border">
                <td className="py-1.5 pr-2">{r.acquired_at ? fmtDate(r.acquired_at).date : <span className="font-sans">Sin lote</span>}</td>
                <td className="text-right py-1.5 px-2">{formatAmount(r.quantity, 8)}</td>
                <td className="text-right py-1.5 px-2">{preciseEur(r.transmission_eur - r.transmission_fees_eur)}</td>
                <td className="text-right py-1.5 px-2">{preciseEur(r.acquisition_eur + r.acquisition_fees_eur)}</td>
                <td className={`text-right py-1.5 pl-2 ${r.no_computable ? 'text-fg-muted' : tone(r.gain_loss_eur)}`}>
                  {signedEur(r.gain_loss_eur)}{r.no_computable && <span className="font-sans"> no computa</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-xs text-fg-subtle">Transmisión y adquisición ya incluyen sus gastos.</p>
    </details>
  )
}

export function FiscalBreakdown({ tx, rows, fifoResult }: {
  tx: Pick<Transaction, 'operation_type' | 'asset' | 'cost_asset'>
  rows: readonly FiscalBreakdownRow[]
  fifoResult: number
}) {
  const t = fiscalTotals(rows)
  if (!t) return null
  const groups = byAssetGroups(rows)
  return (
    <div className="@container space-y-2.5 text-xs">
      {groups.map(g => (
        <section key={g.asset} aria-label={blockTitle(tx, g.asset)} className="rounded-xl border border-border bg-background-secondary px-3.5 py-3">
          <h4 className="mb-2.5 text-[13.5px] font-semibold text-fg">{blockTitle(tx, g.asset)}</h4>
          <Cascade t={fiscalTotals(g.rows)!} />
          {g.rows.length > 1 && <ByLot rows={g.rows} />}
        </section>
      ))}
      {groups.length > 1 && (
        <p className="flex justify-between gap-2 rounded-xl border border-border px-3.5 py-2.5 text-[13.5px] font-semibold">
          <span className="text-fg">Resultado de la operación</span>
          <span className={`mono ${tone(t.result)}`}>{signedEur(t.result)}</span>
        </p>
      )}
      {/* Pérdida no computable (#708): el resultado es el económico; en Fiscal esa parte no resta. */}
      {rows.some(r => r.no_computable) && (
        <p className="text-fg-muted">
          De este resultado, <span className="mono">{signedEur(rows.filter(r => r.no_computable).reduce((s, r) => s + r.gain_loss_eur, 0))}</span> no computa:
          es la pérdida de una donación o una pérdida sin justificar, que en Fiscal no resta.
        </p>
      )}
      {roundingDiffers(t) && <p className="text-fg-subtle">Cada cifra va redondeada al céntimo: su suma puede diferir en un céntimo del resultado, que se calcula sin redondear.</p>}
      {!breakdownMatches(t, fifoResult) && (
        <Notice tipo="aviso">El desglose no cuadra con el resultado del FIFO ({signedEur(fifoResult)}): revisa la operación en Fiscal.</Notice>
      )}
    </div>
  )
}
