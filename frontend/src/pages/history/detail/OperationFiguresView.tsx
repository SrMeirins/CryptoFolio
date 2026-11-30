import { TextTooltip } from '../../../components/ui'
import type { OperationFigures } from './operationFigures'

// Cifras de la cabecera del detalle (#556): cada concepto con su ayuda y,
// debajo, cómo se relacionan. Un concepto que no aplica lo dice en texto.

const TONE = { positive: 'text-positive', negative: 'text-negative' } as const
const SR = { positive: ' (ganancia)', negative: ' (pérdida)' } as const

export function OperationFiguresView({ model }: { model: OperationFigures }) {
  return (
    <div role="group" aria-label="Cifras de la operación" className="rounded-xl border border-border overflow-hidden">
      <dl className="grid grid-cols-2 gap-px bg-border">
        {model.figures.map(f => (
          <div key={f.key} className="bg-background-card px-3 py-2 min-w-0">
            <dt className="text-[10.5px] text-fg-subtle uppercase tracking-widest">
              <TextTooltip label={f.label} tip={f.tip}><span className="underline decoration-dotted underline-offset-2">{f.label}</span></TextTooltip>
            </dt>
            <dd className="mt-1">
              {f.value !== null
                ? <span className={`block text-[15px] font-bold mono tabular-nums ${f.tone ? TONE[f.tone] : 'text-fg'}`}>{f.value}{f.tone && <span className="sr-only">{SR[f.tone]}</span>}</span>
                : <span className="block text-[13px] text-fg-muted">{f.note}</span>}
              {f.value !== null && f.note && <span className="block mt-0.5 text-[11px] text-fg-muted">{f.note}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {model.relation && <p className="px-3 py-2 text-xs text-fg-muted border-t border-border bg-background-card">{model.relation}</p>}
    </div>
  )
}
