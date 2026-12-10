import { Notice } from '../../components/ui'
import { fmtDate } from '../history/helpers'
import { quantity } from '../history/detail/explainOperation'
import type { LlegadaTraspaso } from './types'

// Depósitos que son la llegada de un traspaso entre wallets propias (#693): no
// abren lote ni piden coste, así que se listan aparte en lugar de en la revisión.
export function LlegadasTraspaso({ llegadas }: { llegadas: LlegadaTraspaso[] }) {
  if (llegadas.length === 0) return null
  return (
    <Notice tipo="informacion" compact title={llegadas.length === 1 ? 'Una llegada no necesita coste' : `${llegadas.length} llegadas no necesitan coste`}>
      <p>Son la llegada de un traspaso entre tus wallets: conservan el coste de su origen.</p>
      <ul className="mt-1 space-y-0.5">
        {llegadas.map(l => (
          <li key={l.txKey}>
            {fmtDate(l.timestamp).date} · {quantity(l.amount, l.asset)}: llegada de un traspaso{l.origen ? ` desde ${l.origen}` : ''}
          </li>
        ))}
      </ul>
    </Notice>
  )
}
