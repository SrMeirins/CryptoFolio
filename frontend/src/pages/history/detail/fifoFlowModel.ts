import type { ConsumptionRole, TransactionDetail } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'

// Modelo del diagrama de flujo FIFO del detalle (#556): de dónde viene cada
// lote y adónde van las unidades, agrupado por destino (las tarjetas de
// «Salen de» y sus enlaces están en flowLinks.ts). La frase resumen es corta (cantidad, lotes y destinos agrupados);
// el desglose está en la estructura visual. Funciones puras.

type Fifo = TransactionDetail['fifo']
type Consumed = Fifo['consumed'][number]

/** Ancla de la vida de un lote en el panel, destino de «Ver la vida de este lote». */
export const lotAnchor = (id: string) => `vida-lote-${id}`

const MOVE_OPS = new Set(['WITHDRAW', 'TRANSFER_INTERNAL'])
const DISPOSAL_OPS = new Set(['SELL', 'SELL_FIAT', 'SELL_CRYPTO', 'FEE', 'FEE_NETWORK', 'FEE_EXCHANGE', 'LOST', 'GIFT_SENT', 'MARGIN_REPAY'])

// ── Salen de ────────────────────────────────────────────────────────────────

/** De dónde viene un lote: su operación de origen y, si no es una compra, por qué está ahí. */
export function lotOrigin(c: Pick<Consumed, 'origin' | 'sin_lote'> & { lot?: Pick<Consumed['lot'], 'chain'> }): { label: string; note: string | null; via: 'traspaso' | 'reubicacion' | null } {
  if (c.sin_lote) return { label: 'Sin lote registrado', note: 'Faltan estas unidades en tu historial: se computan con coste 0.', via: null }
  const op = c.origin.operation_type
  const label = opMetaOf({ operation_type: op }).label
  // El último paso de la cadena dice cómo llegó el lote a su wallet (#556).
  const kind = c.lot?.chain?.[c.lot.chain.length - 1]?.kind
  const relocated = { label, note: 'Lo repuso el FIFO global en esa operación: conserva la fecha y el coste de su compra.', via: 'reubicacion' as const }
  if (kind === 'reubicacion') return relocated
  if (kind === 'traspaso' || (!kind && MOVE_OPS.has(op))) return { label, note: 'Llegó por un traspaso: conserva la fecha y el coste de su compra.', via: 'traspaso' }
  if (DISPOSAL_OPS.has(op)) return relocated
  return { label, note: null, via: null }
}

// ── Van a ───────────────────────────────────────────────────────────────────

export interface FlowDestination {
  key: string
  /** «Lote nuevo en Exchange», «Traslado a Fría», «Comisión de red»… */
  label: string
  quantity: number
  asset: string
  /** Lotes que abre la operación en este destino (enlazables a su vida); vacío en una salida. */
  lotIds: string[]
  /** Sin efecto fiscal (traslado, reubicación, devolución de margen). */
  neutral: boolean
  kind: 'nuevo' | 'traslado' | 'reubicacion' | 'salida'
  role: ConsumptionRole | null
}

const EXIT_LABEL: Partial<Record<ConsumptionRole, string>> = {
  comision_red: 'Comisión de red', venta: 'Venta', permuta: 'Entregado en la permuta', comision: 'Pago de comisión',
  perdida: 'Pérdida', donacion: 'Donación', devolucion_margen: 'Devolución del préstamo', intereses_margen: 'Intereses de margen',
}

/** Papeles que no sacan las unidades de tu cartera: van a un lote que abre la misma operación. */
const MOVES: ReadonlySet<ConsumptionRole> = new Set(['traslado', 'reubicacion'])

/**
 * Destinos y, para cada consumo, la clave de su destino: los enlaces del
 * diagrama (flowLinks.ts) la toman de aquí para no recalcularla (#556).
 */
export function flowDestinationIndex(fifo: Fifo): { dests: FlowDestination[]; keyOf: Map<string, string | null> } {
  const relocatedTo = new Set(fifo.consumed.filter(c => c.role === 'reubicacion' && c.destination_name).map(c => c.destination_name))
  const m = new Map<string, FlowDestination>()
  const add = (d: Omit<FlowDestination, 'lotIds'> & { lotId?: string }) => {
    const prev = m.get(d.key)
    if (prev) {
      prev.quantity += d.quantity
      if (d.lotId) prev.lotIds.push(d.lotId)
      return
    }
    const { lotId, ...rest } = d
    m.set(d.key, { ...rest, lotIds: lotId ? [lotId] : [] })
  }
  // Lotes que abre la operación, agrupados por destino: un traspaso de varios
  // lotes de origen abre uno por lote, pero van todos al mismo sitio.
  for (const l of fifo.opened) {
    const kind = !l.source ? 'nuevo' : relocatedTo.has(l.wallet_name) ? 'reubicacion' : 'traslado'
    const label = kind === 'nuevo' ? `Lote nuevo en ${l.wallet_name}` : kind === 'reubicacion' ? `Reubicado a ${l.wallet_name}` : `Traslado a ${l.wallet_name}`
    add({ key: `${kind}-${l.wallet_name}-${l.asset}`, label, kind, quantity: l.quantity_original ?? 0, asset: l.asset, lotId: l.id, neutral: kind !== 'nuevo', role: null })
  }
  // Salidas por papel y activo; un traslado sin lote abierto (destino externo) también.
  const keyOf = new Map<string, string | null>()
  const moved: Consumed[] = []
  for (const c of fifo.consumed) {
    if (MOVES.has(c.role) && fifo.opened.length > 0) { moved.push(c); continue }
    keyOf.set(c.id, `salida-${c.role}-${c.asset}`)
    const label = MOVES.has(c.role) ? `${c.role === 'traslado' ? 'Traslado' : 'Reubicado'} a ${c.destination_name ?? 'otra wallet'}` : EXIT_LABEL[c.role] ?? 'Salida'
    add({ key: `salida-${c.role}-${c.asset}`, label, kind: 'salida', quantity: c.quantity ?? 0, asset: c.asset, neutral: c.fiscal_event_type === 'NONE', role: c.role })
  }
  // Lo que se mueve llega a los lotes que abre la operación en su wallet de
  // destino; sin destino conocido, al primer lote trasladado del mismo activo.
  for (const c of moved) {
    const kind = c.destination_name && relocatedTo.has(c.destination_name) ? 'reubicacion' : 'traslado'
    const key = `${kind}-${c.destination_name ?? ''}-${c.asset}`
    const fallback = [...m.values()].find(d => (d.kind === 'traslado' || d.kind === 'reubicacion') && d.asset === c.asset)
    keyOf.set(c.id, m.has(key) ? key : fallback?.key ?? null)
  }
  return { dests: [...m.values()], keyOf }
}

export function flowDestinations(fifo: Fifo): FlowDestination[] {
  return flowDestinationIndex(fifo).dests
}

// ── Resumen ─────────────────────────────────────────────────────────────────

const q = (n: number, asset: string) => `${formatAmount(n, 8)} ${asset}`

function joinList(parts: string[]): string {
  return parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`
}

function byAsset(items: { quantity: number | null; asset: string }[]): string {
  const m = new Map<string, number>()
  for (const i of items) m.set(i.asset, (m.get(i.asset) ?? 0) + (i.quantity ?? 0))
  return joinList([...m].map(([a, n]) => q(n, a)))
}

/** Destino en pocas palabras para el resumen, sin la cantidad: «a Fría», «para la comisión de red». */
function destText(d: FlowDestination): string {
  if (d.kind === 'traslado') return `a ${d.label.replace(/^Traslado a /, '')}`
  if (d.role === 'comision_red') return 'para la comisión de red'
  if (d.role === 'comision') return 'para el pago de comisión'
  if (d.role === 'venta') return 'vendidos'
  if (d.role === 'permuta') return 'entregados en la permuta'
  return d.label.toLowerCase()
}

const shortDest = (d: FlowDestination) => `${q(d.quantity, d.asset)} ${destText(d)}`

/**
 * Alternativa en texto del diagrama, corta: cuánto sale, de cuántos lotes y
 * adónde va agrupado; lo que entra en lotes nuevos; y la reubicación aparte.
 */
export function flowSummary(fifo: Fifo): string {
  const own = fifo.consumed.filter(c => c.role !== 'reubicacion')
  const relocated = fifo.consumed.filter(c => c.role === 'reubicacion')
  const dests = flowDestinations(fifo)
  const outs = dests.filter(d => d.kind === 'traslado' || d.kind === 'salida')
  const news = dests.filter(d => d.kind === 'nuevo')
  const parts: string[] = []
  if (own.length > 0) {
    const n = new Set(own.map(c => c.lot_id)).size
    const lots = `${n} ${n === 1 ? 'lote' : 'lotes'}`
    parts.push(outs.length === 1 && outs[0].kind === 'salida'
      ? `Salen ${byAsset(own)} de ${lots}, ${destText(outs[0])}.`
      : `Salen ${byAsset(own)} de ${lots}: ${joinList(outs.map(shortDest))}.`)
  }
  if (news.length > 0) parts.push(`${own.length ? 'Entran' : 'Entran en tu cartera'} ${joinList(news.map(d => `${q(d.quantity, d.asset)} en un lote nuevo en ${d.label.replace(/^Lote nuevo en /, '')}`))}.`)
  if (relocated.length > 0) {
    const to = [...new Set(relocated.map(c => c.destination_name).filter(Boolean))] as string[]
    parts.push(`Además, ${byAsset(relocated)} se ${relocated.length === 1 ? 'reubica' : 'reubican'}${to.length ? ` a ${joinList(to)}` : ''}, sin efecto fiscal.`)
  }
  return parts.length ? parts.join(' ') : 'No mueve lotes FIFO.'
}
