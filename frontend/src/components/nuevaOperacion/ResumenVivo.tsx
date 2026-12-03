import { AlertCircle, Wallet } from 'lucide-react'
import type { Resumen, Tono } from './resumenVivo'

const COLOR: Record<Tono, string> = { positivo: 'text-positive-ink', negativo: 'text-negative-ink', neutro: 'text-fg' }

/** Columna derecha del paso 2 (#551): efecto en la cartera y efecto fiscal, al instante. */
export function ResumenVivo({ resumen, calculando }: { resumen: Resumen; calculando: boolean }) {
  const { cartera, fiscal, avisos } = resumen
  return (
    <aside aria-label="Resumen en vivo" aria-busy={calculando} className="space-y-3 md:sticky md:top-0 md:self-start">
      <section className="rounded-xl border border-border bg-background-tertiary/50 p-4 space-y-2 min-h-[10.5rem]">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-fg-muted">
          <Wallet size={12} aria-hidden="true" /> En tu cartera
        </h3>
        {cartera.length === 0
          ? <p className="text-xs text-fg-muted">Rellena el activo y la cantidad para ver qué cambia.</p>
          : <dl className="space-y-1.5 text-sm">
              {cartera.map((l, i) => (
                <div key={i} className="flex justify-between gap-3">
                  <dt className="text-fg-muted">{l.etiqueta}</dt>
                  <dd className={`mono font-medium text-right ${COLOR[l.tono]}`}>{l.valor}</dd>
                </div>
              ))}
            </dl>}
      </section>

      <section className="rounded-xl border border-border bg-background-tertiary/50 p-4 space-y-1">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-muted">{fiscal.titulo}</h3>
        {/* Altura fija: el importe y el texto aparecen sin mover el resto. */}
        <p data-testid="efecto-fiscal" className={`mono text-xl font-semibold min-h-7 ${COLOR[fiscal.tono]}`}>{fiscal.valor ?? '\u00a0'}</p>
        <p className="text-xs text-fg-muted leading-relaxed min-h-[3.75rem]">{fiscal.detalle}</p>
      </section>

      <div className="space-y-3 min-h-[5.5rem]">
      {avisos.map(a => (
        <div key={a} role="alert" className="flex items-start gap-2 p-3 bg-warning/5 border border-warning/20 rounded-lg text-xs text-warning">
          <AlertCircle size={12} aria-hidden="true" className="shrink-0 mt-0.5" /> {a}
        </div>
      ))}
      </div>
    </aside>
  )
}
