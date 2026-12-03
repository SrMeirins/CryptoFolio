import { useState } from 'react'
import { AlertCircle, ChevronDown } from 'lucide-react'
import type { Resumen, Tono } from './resumenVivo'

const COLOR: Record<Tono, string> = { positivo: 'text-positive-ink', negativo: 'text-negative-ink', neutro: 'text-fg' }

/**
 * Columna derecha del paso 2 (#551): lo esencial en grande (qué cambia en la
 * cartera y la ganancia o pérdida estimada) y el detalle plegado. Las alturas de
 * cada zona están reservadas: nada de lo que aparece empuja el formulario. En
 * pantallas estrechas queda fijo abajo, siempre a la vista.
 */
export function ResumenVivo({ resumen, calculando, ayuda, sinCambios = false }: {
  resumen: Resumen
  calculando: boolean
  /** El tipo no mueve nada en la cartera (operación ignorada). */
  sinCambios?: boolean
  /** Explicación del tipo y su tratamiento fiscal, en el detalle plegado. */
  ayuda: Ayuda
}) {
  const { cartera, fiscal, avisos } = resumen
  // Lo grande: lo que entra y sale. El saldo restante y la comisión van al detalle.
  const principales = cartera.filter(l => l.etiqueta === 'Entra' || l.etiqueta === 'Sale' || l.etiqueta === 'Mueve')
  return (
    <aside aria-label="Resumen en vivo" aria-busy={calculando}
      className="space-y-3 md:sticky md:top-0 md:self-start max-md:sticky max-md:bottom-0 max-md:-mx-5 max-md:-mb-5 max-md:px-5 max-md:py-2 max-md:bg-background-card max-md:border-t max-md:border-border max-md:shadow-[0_-8px_16px_-8px_rgb(0_0_0/0.25)]">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-1">
        <section aria-label="En tu cartera" className="rounded-xl border border-border bg-background-tertiary/50 p-4 max-md:p-3 md:min-h-[7.5rem]">
          <h3 className="text-sm font-medium text-fg-muted">En tu cartera</h3>
          {principales.length === 0
            ? <p className="mt-1 text-sm text-fg-muted">{sinCambios ? 'Sin cambios en tu cartera.' : 'Rellena el activo y la cantidad.'}</p>
            : <dl className="mt-1 space-y-0.5">
                {principales.map((l, i) => (
                  <div key={i}>
                    <dt className="sr-only">{l.etiqueta}</dt>
                    <dd className={`mono text-lg md:text-xl font-semibold ${COLOR[l.tono]}`}>{l.valor}</dd>
                    {l.nota && <dd className="text-sm text-fg-muted truncate">{l.nota}</dd>}
                  </div>
                ))}
              </dl>}
        </section>

        <section aria-label={fiscal.titulo} className="rounded-xl border border-border bg-background-tertiary/50 p-4 max-md:p-3 md:min-h-[7.5rem]">
          <h3 className="text-sm font-medium text-fg-muted">{fiscal.titulo}</h3>
          <p data-testid="efecto-fiscal" className={`mono text-2xl md:text-3xl font-semibold min-h-9 mt-1 ${COLOR[fiscal.tono]}`}>{fiscal.valor ?? ' '}</p>
          {/* En móvil, sin cifra, el motivo en corto: antes la tarjeta quedaba vacía. */}
          <p className="text-sm text-fg-muted leading-snug md:min-h-[2.5rem] max-md:text-xs max-md:line-clamp-2">{fiscal.valor === null ? fiscal.detalle : ''}</p>
        </section>
      </div>

      <div className="md:min-h-[4.5rem] space-y-2">
        {avisos.map(a => (
          <div key={a} role="alert" className="flex items-start gap-2 p-3 bg-warning/10 border border-warning/30 rounded-lg text-sm text-warning-ink">
            <AlertCircle size={16} aria-hidden="true" className="shrink-0 mt-0.5" /> {a}
          </div>
        ))}
      </div>

      <div className="max-md:hidden"><DetalleResumen resumen={resumen} ayuda={ayuda} /></div>
    </aside>
  )
}

type Ayuda = { titulo: string; texto: string; ejemplo?: string; fiscal: string }

/** Detalle plegado del resumen (#551): saldo restante, cómo se calcula y tratamiento fiscal. En móvil va tras el formulario. */
export function DetalleResumen({ resumen, ayuda, id = 'resumen-detalle' }: { resumen: Resumen; ayuda: Ayuda; id?: string }) {
  const [abierto, setAbierto] = useState(false)
  const { cartera, fiscal } = resumen
  const detalle = cartera.filter(l => !(l.etiqueta === 'Entra' || l.etiqueta === 'Sale' || l.etiqueta === 'Mueve'))
  return (
    <div>
      <button type="button" aria-expanded={abierto} aria-controls={id} onClick={() => setAbierto(a => !a)}
        className="flex items-center gap-2 text-sm font-medium text-brand-ink rounded-lg px-1 py-1 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
        <ChevronDown size={16} aria-hidden="true" className={`transition-transform ${abierto ? '' : '-rotate-90'}`} />
        Ver detalle y ayuda fiscal
      </button>
      <div id={id} hidden={!abierto} className="mt-2 space-y-3 text-sm text-fg-muted leading-relaxed">
        {detalle.length > 0 && (
          <dl className="space-y-1">
            {detalle.map((l, i) => (
              <div key={i} className="flex justify-between gap-3"><dt>{l.etiqueta}</dt><dd className={`mono text-right ${COLOR[l.tono]}`}>{l.valor}</dd></div>
            ))}
          </dl>
        )}
        <p>{fiscal.detalle}</p>
        <div>
          <p className="font-medium text-fg">{ayuda.titulo}</p>
          <p>{ayuda.texto}</p>
          {ayuda.ejemplo && <p className="mt-1 italic">{ayuda.ejemplo}</p>}
        </div>
        <div>
          <p className="font-medium text-fg">Tratamiento fiscal en España</p>
          <p>{ayuda.fiscal}</p>
        </div>
      </div>
    </div>
  )
}
