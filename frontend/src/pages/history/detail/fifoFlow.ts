import type { ConsumptionRole, TransactionDetail } from '../../../api/portfolio'
import { formatAmount } from '../../../utils/format'
import { roleText } from './fifoText'

// Modelo del diagrama de flujo FIFO del detalle (#556): de qué lotes salen las
// unidades y adónde van (lotes que abre, ventas y demás salidas, y la parte
// que se reubica por el FIFO global, #476). Funciones puras: el componente
// solo pinta y la frase resumen es la alternativa en texto del diagrama.

type Fifo = TransactionDetail['fifo']

/** Ancla de la vida de un lote en el panel, destino de «Ver la vida de este lote». */
export const lotAnchor = (id: string) => `vida-lote-${id}`

export interface FlowDestination {
  key: string
  /** «Lote nuevo en Exchange», «Traslado a Fría», «Venta»… */
  label: string
  quantity: number
  asset: string
  /** Lote que abre la operación (enlazable a su vida); null en una salida. */
  lotId: string | null
  /** Sin efecto fiscal (traslado, reubicación, devolución de margen). */
  neutral: boolean
}

/** Papeles que no sacan las unidades de tu cartera: van a un lote que abre la misma operación. */
const MOVES: ReadonlySet<ConsumptionRole> = new Set(['traslado', 'reubicacion'])

export function flowDestinations(fifo: Fifo): FlowDestination[] {
  // Lote reubicado (#476): el consumo «reubicacion» dice a qué wallet va.
  const relocatedTo = new Set(fifo.consumed.filter(c => c.role === 'reubicacion' && c.destination_name).map(c => c.destination_name))
  const lots: FlowDestination[] = fifo.opened.map(l => ({
    key: `lote-${l.id}`,
    label: !l.source ? `Lote nuevo en ${l.wallet_name}` : relocatedTo.has(l.wallet_name) ? `Reubicado a ${l.wallet_name}` : `Traslado a ${l.wallet_name}`,
    quantity: l.quantity_original ?? 0, asset: l.asset, lotId: l.id, neutral: !!l.source,
  }))
  // Salidas agrupadas por papel y activo; los traslados solo si no abren lote (destino sin lote).
  const exits = new Map<string, FlowDestination>()
  for (const c of fifo.consumed) {
    if (MOVES.has(c.role) && fifo.opened.length > 0) continue
    const key = `salida-${c.role}-${c.asset}`
    const prev = exits.get(key)
    const label = roleText(c.role, c.destination_name)
    exits.set(key, { key, label, quantity: (prev?.quantity ?? 0) + (c.quantity ?? 0), asset: c.asset, lotId: null, neutral: c.fiscal_event_type === 'NONE' })
  }
  return [...lots, ...exits.values()]
}

/** «0,5 AAA» o «0,5 AAA y 0,01 BBB»: cantidades sumadas por activo. */
function byAsset(items: { quantity: number | null; asset: string }[]): string {
  const m = new Map<string, number>()
  for (const i of items) m.set(i.asset, (m.get(i.asset) ?? 0) + (i.quantity ?? 0))
  return joinList([...m].map(([a, q]) => `${formatAmount(q, 8)} ${a}`))
}

function joinList(parts: string[]): string {
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`
}

/** Alternativa en texto del diagrama: qué sale, de cuántos lotes y adónde va. */
export function flowSummary(fifo: Fifo): string {
  // La reubicación (#476) mueve la misma cantidad que se vende desde otra
  // wallet: se cuenta aparte para no sumar dos veces las unidades.
  const relocated = fifo.consumed.filter(c => c.role === 'reubicacion')
  const own = fifo.consumed.filter(c => c.role !== 'reubicacion')
  const relocatedWallets = new Set(relocated.map(c => c.destination_name))
  const dests = flowDestinations(fifo).filter(d => !(relocated.length && d.lotId && d.label.startsWith('Reubicado a ')))
  const to = joinList(dests.map(d => `${d.label.charAt(0).toLowerCase()}${d.label.slice(1)} (${formatAmount(d.quantity, 8)} ${d.asset})`))
  if (own.length === 0 && relocated.length === 0) {
    return dests.length ? `No sale de ningún lote: entra en tu cartera como ${to}.` : 'No mueve lotes FIFO.'
  }
  const n = new Set(own.map(c => c.lot_id)).size
  const main = own.length ? `Salen ${byAsset(own)} de ${n} ${n === 1 ? 'lote' : 'lotes'} y van a: ${to}.` : ''
  const moved = relocated.length
    ? `${main ? ' ' : ''}Además, ${byAsset(relocated)} se ${relocated.length === 1 ? 'reubica' : 'reubican'} a ${joinList([...relocatedWallets].filter(Boolean) as string[])} sin efecto fiscal.`
    : ''
  return `${main}${moved}`
}
