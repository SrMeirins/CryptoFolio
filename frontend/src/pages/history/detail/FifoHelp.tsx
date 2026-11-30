import type { Transaction } from '../../../api/portfolio'
import { fifoHelp } from './fifoHelp'

// Ayuda «Cómo actúa el FIFO» del detalle (#556), plegada y según el tipo.

export function FifoHelp({ tx }: { tx: Transaction }) {
  return (
    <details className="group text-xs">
      <summary className="cursor-pointer text-brand-ink hover:underline rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
        Cómo actúa el FIFO en esta operación
      </summary>
      <div className="mt-2 space-y-1.5 text-fg-muted">
        {fifoHelp(tx).map(p => <p key={p}>{p}</p>)}
      </div>
    </details>
  )
}
