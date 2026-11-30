import type { FiscalBreakdownRow } from '../../../api/portfolio'
import { Notice } from '../../../components/ui'
import { preciseEur, signedEur } from './fifoText'
import { breakdownMatches, byAssetGroups, fiscalTotals, roundingDiffers, type FiscalTotals } from './fiscalBreakdown'

// Cálculo fiscal desglosado del detalle (#556), como lo pide la Renta: valor
// de transmisión, menos sus gastos, menos el valor de adquisición y sus
// gastos, da el resultado. Las cifras son las de Fiscal, en euros. Una
// comisión pagada en otro activo (p. ej. BNB) es su propia transmisión: con
// varios activos, un bloque por activo y el total de la operación.

const tone = (v: number) => (Math.abs(v) < 0.005 ? 'text-fg' : v > 0 ? 'text-positive' : 'text-negative')

function Lines({ t, title, resultLabel }: { t: FiscalTotals; title?: string; resultLabel: string }) {
  const lines: { label: string; value: string; minus: boolean }[] = [
    { label: 'Valor de transmisión', value: preciseEur(t.transmission), minus: false },
    { label: 'Gastos de transmisión', value: preciseEur(t.transmissionFees), minus: true },
    { label: 'Valor de adquisición', value: preciseEur(t.acquisition), minus: true },
    { label: 'Gastos de adquisición', value: preciseEur(t.acquisitionFees), minus: true },
  ]
  return (
    <div>
      {title && <h4 className="text-xs font-semibold text-fg-muted mb-1.5">{title}</h4>}
      <dl className="rounded-lg border border-border divide-y divide-border">
        {lines.map(l => (
          <div key={l.label} className="flex justify-between gap-2 px-3 py-1.5">
            <dt className="text-fg-muted">{l.minus && <span aria-hidden="true">− </span>}{l.label}{l.minus && <span className="sr-only"> (se resta)</span>}</dt>
            <dd className="mono text-fg">{l.value}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-2 px-3 py-1.5 font-semibold">
          <dt className="text-fg">{resultLabel}</dt>
          <dd className={`mono ${tone(t.result)}`}>{signedEur(t.result)}</dd>
        </div>
      </dl>
    </div>
  )
}

export function FiscalBreakdown({ rows, fifoResult }: { rows: readonly FiscalBreakdownRow[]; fifoResult: number }) {
  const t = fiscalTotals(rows)
  if (!t) return null
  const groups = byAssetGroups(rows)
  return (
    <div className="space-y-3 text-xs">
      {groups.length > 1
        ? (
          <>
            {groups.map(g => <Lines key={g.asset} t={fiscalTotals(g.rows)!} title={g.asset} resultLabel={`Resultado de ${g.asset}`} />)}
            <div className="flex justify-between gap-2 rounded-lg border border-border px-3 py-1.5 font-semibold">
              <span className="text-fg">Resultado de la operación</span>
              <span className={`mono ${tone(t.result)}`}>{signedEur(t.result)}</span>
            </div>
          </>
        )
        : <Lines t={t} resultLabel="Resultado" />}
      {roundingDiffers(t) && <p className="text-fg-subtle">Cada cifra va redondeada al céntimo: su suma puede diferir en un céntimo del resultado, que se calcula sin redondear.</p>}
      {rows.length > groups.length && <p className="text-fg-subtle">Suma de {rows.length} lotes, cada uno con su fecha de adquisición.</p>}
      {!breakdownMatches(t, fifoResult) && (
        <Notice tipo="aviso">El desglose no cuadra con el resultado del FIFO ({signedEur(fifoResult)}): revisa la operación en Fiscal.</Notice>
      )}
    </div>
  )
}
