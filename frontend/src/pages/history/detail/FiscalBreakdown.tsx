import type { FiscalBreakdownRow } from '../../../api/portfolio'
import { Notice } from '../../../components/ui'
import { preciseEur, signedEur } from './fifoText'
import { breakdownMatches, fiscalTotals } from './fiscalBreakdown'

// Cálculo fiscal desglosado del detalle (#556), como lo pide la Renta: valor
// de transmisión, menos sus gastos, menos el valor de adquisición y sus
// gastos, da el resultado. Las cifras son las de Fiscal, en euros.

const tone = (v: number) => (Math.abs(v) < 0.005 ? 'text-fg' : v > 0 ? 'text-positive' : 'text-negative')

export function FiscalBreakdown({ rows }: { rows: readonly FiscalBreakdownRow[] }) {
  const t = fiscalTotals(rows)
  if (!t) return null
  const lines: { label: string; value: string; sign: '' | '−' }[] = [
    { label: 'Valor de transmisión', value: preciseEur(t.transmission), sign: '' },
    { label: 'Gastos de transmisión', value: preciseEur(t.transmissionFees), sign: '−' },
    { label: 'Valor de adquisición', value: preciseEur(t.acquisition), sign: '−' },
    { label: 'Gastos de adquisición', value: preciseEur(t.acquisitionFees), sign: '−' },
  ]
  return (
    <div className="space-y-2 text-xs">
      <dl className="rounded-lg border border-border divide-y divide-border">
        {lines.map(l => (
          <div key={l.label} className="flex justify-between gap-2 px-3 py-1.5">
            <dt className="text-fg-muted">{l.sign && <span aria-hidden="true">{l.sign} </span>}{l.label}{l.sign && <span className="sr-only"> (se resta)</span>}</dt>
            <dd className="mono text-fg">{l.value}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-2 px-3 py-1.5 font-semibold">
          <dt className="text-fg">Resultado</dt>
          <dd className={`mono ${tone(t.result)}`}>{signedEur(t.result)}</dd>
        </div>
      </dl>
      {rows.length > 1 && <p className="text-fg-subtle">Suma de {rows.length} lotes, cada uno con su fecha de adquisición.</p>}
      {!breakdownMatches(t) && (
        <Notice tipo="aviso">El desglose no cuadra con el resultado del FIFO por {preciseEur(t.computed - t.result)}: revisa la operación en Fiscal.</Notice>
      )}
    </div>
  )
}
