import { useState } from 'react'
import { AlertCircle, ChevronDown, ChevronUp } from 'lucide-react'
import { Skeleton } from '../ui'
import type { LineaCartera, Resumen, Tono } from './resumenVivoLogic'
import { TACTIL } from './estilos'

const COLOR: Record<Tono, string> = { positivo: 'text-positive-ink', negativo: 'text-negative-ink', neutro: 'text-fg' }
const PRINCIPALES = new Set(['Entra', 'Sale'])
/** Línea que va junto a lo que entra y sale (también la comisión en otro activo, #679). */
const esPrincipal = (l: LineaCartera) => PRINCIPALES.has(l.etiqueta) || !!l.principal

type Ayuda = { titulo: string; texto: string; ejemplo?: string; fiscal: string }

/**
 * Columna derecha del paso 2 (#551): una sola tarjeta compacta con lo que cambia
 * en la cartera, el efecto fiscal y, justo debajo, el detalle y la ayuda. En
 * pantallas estrechas es una barra fija de una línea (el dato principal y una
 * flecha) que se despliega: así no tapa los campos ni las listas.
 */
export function ResumenVivo({ resumen, calculando, ayuda, sinCambios = false }: {
  resumen: Resumen
  calculando: boolean
  /** El tipo no mueve nada en la cartera (operación ignorada). */
  sinCambios?: boolean
  /** Explicación del tipo y su tratamiento fiscal, en el detalle plegado. */
  ayuda: Ayuda
}) {
  const [abiertoMovil, setAbiertoMovil] = useState(false)
  const principales = resumen.cartera.filter(esPrincipal)
  // Dato de la barra móvil: el efecto fiscal si lo hay; si no, lo primero que entra o sale.
  const dato = resumen.fiscal.valor !== null
    ? { texto: resumen.fiscal.valor, tono: resumen.fiscal.tono, etiqueta: resumen.fiscal.titulo }
    : principales[0] ? { texto: principales[0].valor, tono: principales[0].tono, etiqueta: 'En tu cartera' } : null

  return (
    <aside aria-label="Resumen en vivo" aria-busy={calculando}
      className="md:sticky md:top-0 md:self-start max-md:sticky max-md:bottom-0 max-md:-mx-5 max-md:-mb-5 max-md:bg-background-card max-md:border-t max-md:border-border max-md:shadow-[0_-8px_16px_-8px_rgb(0_0_0/0.25)]">
      {/* Barra móvil: una línea con el dato principal; se despliega con la flecha. */}
      <button type="button" aria-expanded={abiertoMovil} aria-controls="resumen-tarjeta" onClick={() => setAbiertoMovil(a => !a)}
        className="md:hidden w-full flex items-center gap-3 px-5 min-h-12 text-left focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand">
        <span className="text-sm font-medium text-fg-muted shrink-0">Resumen</span>
        <span className="min-w-0 flex-1 truncate text-right">
          {dato
            ? <><span className="sr-only">{dato.etiqueta}: </span><span className={`mono text-base font-semibold ${COLOR[dato.tono]}`}>{dato.texto}</span>
              {resumen.fiscal.noComputa && <span className="ml-1.5 text-sm text-fg-muted">{resumen.fiscal.noComputa.todo ? resumen.fiscal.noComputa.texto : `(${resumen.fiscal.noComputa.texto})`}</span>}</>
            : <span className="text-sm text-fg-muted">{calculando ? 'Calculando…' : 'Completa los datos'}</span>}
          {resumen.avisos.length > 0 && <AlertCircle size={16} aria-label="Con avisos" className="inline ml-2 -mt-0.5 text-warning-ink" />}
        </span>
        {abiertoMovil ? <ChevronDown size={18} aria-hidden="true" className="shrink-0 text-fg-muted" /> : <ChevronUp size={18} aria-hidden="true" className="shrink-0 text-fg-muted" />}
      </button>

      <div id="resumen-tarjeta" className={`${abiertoMovil ? '' : 'max-md:hidden'} max-md:max-h-[45vh] max-md:overflow-y-auto max-md:px-5 max-md:pb-3`}>
        <div className="rounded-xl border border-border bg-background-tertiary/50 p-4 space-y-3">
          <section aria-label="En tu cartera">
            <h3 className="text-sm font-medium text-fg-muted">En tu cartera</h3>
            {principales.length === 0
              ? <p className="mt-0.5 text-sm text-fg-muted">{sinCambios ? 'Sin cambios en tu cartera.' : 'Rellena el activo y la cantidad.'}</p>
              : <dl className="mt-0.5 space-y-0.5">
                  {principales.map((l, i) => (
                    <div key={i} className="flex flex-wrap items-baseline gap-x-2">
                      <dt className="sr-only">{l.etiqueta}</dt>
                      <dd className={`mono text-lg font-semibold ${COLOR[l.tono]}`}>{l.valor}</dd>
                      {l.nota && <dd className="text-sm text-fg-muted">{l.nota}</dd>}
                      {l.principal && <dd className="text-sm text-fg-muted">{l.etiqueta.toLowerCase()}</dd>}
                    </div>
                  ))}
                </dl>}
          </section>

          <section aria-label={resumen.fiscal.titulo} className="border-t border-border pt-3">
            <h3 className="text-sm font-medium text-fg-muted">{resumen.fiscal.titulo}</h3>
            {resumen.fiscal.valor !== null
              ? <p data-testid="efecto-fiscal" className={`mono text-2xl font-semibold ${COLOR[resumen.fiscal.tono]} ${calculando ? 'opacity-60' : ''}`}>{resumen.fiscal.valor}</p>
              : calculando
                ? <div data-testid="efecto-fiscal" className="py-1"><Skeleton className="h-7 w-32" /><span className="sr-only">Calculando…</span></div>
                : <p data-testid="efecto-fiscal" className="sr-only">Sin cifra</p>}
            {resumen.fiscal.noComputa && !resumen.fiscal.noComputa.todo && <p className="mono text-sm text-fg-muted">{resumen.fiscal.noComputa.texto}</p>}
            {(resumen.fiscal.valor === null && !calculando) && <p className="text-sm text-fg-muted leading-snug">{resumen.fiscal.detalle}</p>}
          </section>

          {resumen.avisos.length > 0 && (
            <div className="space-y-2">
              {resumen.avisos.map(a => (
                <div key={a} role="alert" className="flex items-start gap-2 p-2.5 bg-warning/10 border border-warning/30 rounded-lg text-sm text-warning-ink">
                  <AlertCircle size={16} aria-hidden="true" className="shrink-0 mt-0.5" /> {a}
                </div>
              ))}
            </div>
          )}

          <div className="border-t border-border pt-1"><DetalleResumen resumen={resumen} ayuda={ayuda} /></div>
        </div>
      </div>
    </aside>
  )
}

/** Detalle plegado del resumen (#551): saldo restante, cómo se calcula y tratamiento fiscal. */
export function DetalleResumen({ resumen, ayuda, id = 'resumen-detalle' }: { resumen: Resumen; ayuda: Ayuda; id?: string }) {
  const [abierto, setAbierto] = useState(false)
  const { cartera, fiscal } = resumen
  const detalle = cartera.filter(l => !esPrincipal(l))
  return (
    <div>
      <button type="button" aria-expanded={abierto} aria-controls={id} onClick={() => setAbierto(a => !a)}
        className={`flex items-center gap-2 text-sm font-medium text-brand-ink rounded-lg px-1 -mx-1 ${TACTIL} focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand`}>
        <ChevronDown size={16} aria-hidden="true" className={`transition-transform ${abierto ? '' : '-rotate-90'}`} />
        Ver detalle y ayuda fiscal
      </button>
      <div id={id} hidden={!abierto} className="mt-1 space-y-3 text-sm text-fg-muted leading-relaxed">
        {detalle.length > 0 && (
          <dl className="space-y-1">
            {detalle.map((l, i) => (
              <div key={i} className="flex justify-between gap-3"><dt>{l.etiqueta}</dt><dd className={`mono text-right ${COLOR[l.tono]}`}>{l.valor}</dd></div>
            ))}
          </dl>
        )}
        {fiscal.valor !== null && <p>{fiscal.detalle}</p>}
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
