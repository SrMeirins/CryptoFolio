import { AlertCircle, Wallet } from 'lucide-react'
import { pnlColor } from '../../utils/format'
import type { Resumen, Tono } from './resumenVivo'

const COLOR: Record<Tono, string> = { positivo: 'text-positive', negativo: 'text-negative', neutro: 'text-fg' }

/** Columna derecha del paso 2 (#551): efecto en la cartera y efecto fiscal, al instante. */
export function ResumenVivo({ resumen, calculando }: { resumen: Resumen; calculando: boolean }) {
  const { cartera, fiscal, avisos } = resumen
  return (
    <aside aria-label="Resumen en vivo" aria-busy={calculando} className={`space-y-3 md:sticky md:top-0 md:self-start transition-opacity ${calculando ? 'opacity-60' : ''}`}>
      <section className="rounded-xl border border-border bg-background-tertiary/50 p-4 space-y-2">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
          <Wallet size={12} aria-hidden="true" /> En tu cartera
        </h3>
        {cartera.length === 0
          ? <p className="text-xs text-fg-subtle">Rellena el activo y la cantidad para ver qué cambia.</p>
          : <dl className="space-y-1.5 text-sm">
              {cartera.map((l, i) => (
                <div key={i} className="flex justify-between gap-3">
                  <dt className="text-fg-subtle">{l.etiqueta}</dt>
                  <dd className={`mono font-medium text-right ${COLOR[l.tono]}`}>{l.valor}</dd>
                </div>
              ))}
            </dl>}
      </section>

      <section className="rounded-xl border border-border bg-background-tertiary/50 p-4 space-y-1">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">{fiscal.titulo}</h3>
        {fiscal.valor !== null && (
          <p data-testid="efecto-fiscal" className={`mono text-xl font-semibold ${fiscal.tono === 'neutro' ? pnlColor(0) : COLOR[fiscal.tono]}`}>{fiscal.valor}</p>
        )}
        <p className="text-xs text-fg-subtle leading-relaxed">{fiscal.detalle}</p>
      </section>

      {avisos.map(a => (
        <div key={a} role="alert" className="flex items-start gap-2 p-3 bg-warning/5 border border-warning/20 rounded-lg text-xs text-warning">
          <AlertCircle size={12} aria-hidden="true" className="shrink-0 mt-0.5" /> {a}
        </div>
      ))}
    </aside>
  )
}
