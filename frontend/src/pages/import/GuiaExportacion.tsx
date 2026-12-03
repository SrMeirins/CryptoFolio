import { ChevronDown } from 'lucide-react'
import { cardClasses } from '../../components/ui'
import { ExchangeBadge } from './ExchangeBadge'
import { EXCHANGE_HELP, type ExchangeGuia, type PasoGuia } from './guiaDatos'
import { IlustracionPaso } from './GuiaIlustraciones'

const NOMBRE: Record<ExchangeGuia, string> = { binance: 'Binance', bitvavo: 'Bitvavo' }

function Pasos({ pasos }: { pasos: PasoGuia[] }) {
  return (
    <ol className="space-y-3">
      {pasos.map((p, i) => (
        <li key={p.texto} className="flex items-center gap-3 text-sm text-fg">
          <span className="hidden sm:block"><IlustracionPaso tipo={p.ilustracion} /></span>
          <span className="grid place-items-center size-6 rounded-full bg-background-tertiary text-sm font-medium shrink-0" aria-hidden="true">{i + 1}</span>
          <span>{p.texto}</span>
        </li>
      ))}
    </ol>
  )
}

// Guía de exportación (#549): un apartado plegable por exchange, abierto solo
// el elegido, con pasos cortos y un esquema propio por paso (sin capturas).
export function GuiaExportacion({ abierta, onCambiar }: { abierta: ExchangeGuia | null; onCambiar: (g: ExchangeGuia | null) => void }) {
  return (
    <section id="guia-exportar" aria-labelledby="guia-titulo" className={cardClasses('none', 'overflow-hidden')}>
      <h2 id="guia-titulo" className="px-4 pt-3 pb-1 text-base font-medium text-fg">Cómo exportar tu historial</h2>
      {(Object.keys(EXCHANGE_HELP) as ExchangeGuia[]).map(ex => {
        const help = EXCHANGE_HELP[ex]
        const abierto = abierta === ex
        return (
          <div key={ex} className="border-t border-border first-of-type:border-t-0">
            <h3>
              <button type="button" aria-expanded={abierto} aria-controls={abierto ? `guia-${ex}` : undefined} onClick={() => onCambiar(abierto ? null : ex)}
                className="w-full flex items-center gap-3 px-4 py-3 text-sm text-fg hover:bg-overlay/5 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/60">
                <ExchangeBadge exchange={ex} size={20} />
                <span className="font-medium">{NOMBRE[ex]}</span>
                <ChevronDown size={16} className={`ml-auto text-fg-muted transition-transform ${abierto ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>
            </h3>
            {abierto && (
              <div id={`guia-${ex}`} className="px-4 pb-4 space-y-4">
                <Pasos pasos={help.steps} />
                <p className="text-sm text-fg-muted">{help.note}</p>
                {help.retiradas && (
                  <details className="rounded-lg border border-border px-3 py-2">
                    <summary className="cursor-pointer text-sm font-medium text-fg">Opcional: historial de retiradas</summary>
                    <div className="pt-3 space-y-3">
                      <p className="text-sm text-fg-muted">Trae la dirección de cada retiro para reconocer tus wallets. Súbelo junto al de transacciones.</p>
                      <Pasos pasos={help.retiradas} />
                    </div>
                  </details>
                )}
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}
