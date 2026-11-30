import type { ConsumptionRole, TransactionDetail } from '../../../api/portfolio'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount } from '../../../utils/format'
import { feePaymentNote } from './fifoText'

// Modelo del diagrama de flujo FIFO del detalle (#556): de qué lotes salen las
// unidades, agrupados por lo que se hace con ellos, y adónde van, agrupado por
// destino. La frase resumen es corta (cantidad, lotes y destinos agrupados);
// el desglose está en la estructura visual. Funciones puras.

type Fifo = TransactionDetail['fifo']
type Consumed = Fifo['consumed'][number]

/** Ancla de la vida de un lote en el panel, destino de «Ver la vida de este lote». */
export const lotAnchor = (id: string) => `vida-lote-${id}`

const MOVE_OPS = new Set(['WITHDRAW', 'TRANSFER_INTERNAL'])
const DISPOSAL_OPS = new Set(['SELL', 'SELL_FIAT', 'SELL_CRYPTO', 'FEE', 'FEE_NETWORK', 'FEE_EXCHANGE', 'LOST', 'GIFT_SENT', 'MARGIN_REPAY'])

// ── Salen de ────────────────────────────────────────────────────────────────

export interface SourceGroup {
  key: string
  role: ConsumptionRole
  /** «Pagan la comisión de red», «Se traspasan a Fría»… */
  title: string
  /** Qué significa para el FIFO y para Fiscal. */
  explanation: string
  asset: string
  quantity: number
  lots: Consumed[]
}

const SOURCE_TEXT: Record<ConsumptionRole, (dest: string | null) => [string, string]> = {
  comision_red: () => ['Pagan la comisión de red', 'Se entregan para pagar el envío: es una transmisión con su ganancia o pérdida.'],
  traslado: d => [d ? `Se traspasan a ${d}` : 'Se traspasan', 'Conservan su fecha y su coste: sin efecto fiscal.'],
  reubicacion: d => [d ? `Se reubican a ${d}` : 'Se reubican', 'El FIFO usó un lote más antiguo de otra wallet; esta misma cantidad lo repone allí, sin efecto fiscal.'],
  venta: () => ['Se venden', 'Transmisión: el resultado es lo obtenido menos lo que costaron.'],
  permuta: () => ['Se entregan en la permuta', 'Transmisión al valor de mercado: el resultado es ese valor menos lo que costaron.'],
  comision: () => ['Pago de comisión', 'Se entregan para pagar la comisión de la operación: es una transmisión con su ganancia o pérdida.'],
  perdida: () => ['Se dan por perdidos', 'Salen sin nada a cambio: su coste es una pérdida.'],
  donacion: () => ['Se donan', 'Transmisión al valor de mercado aunque no recibas nada.'],
  devolucion_margen: () => ['Devuelven el préstamo de margen', 'Devolver el principal no tiene efecto fiscal.'],
  intereses_margen: () => ['Pagan intereses de margen', 'El exceso sobre lo prestado son intereses: una transmisión con pérdida.'],
  otro: () => ['Salen', 'Consumo del FIFO.'],
}

export function sourceGroups(fifo: Fifo, op?: { operation_type: string; asset?: string | null }): SourceGroup[] {
  const m = new Map<string, SourceGroup>()
  for (const c of fifo.consumed) {
    const key = `${c.role}-${c.destination_name ?? ''}-${c.asset}-${c.fiscal_event_type === 'NONE'}`
    const g = m.get(key)
    if (g) { g.lots.push(c); g.quantity += c.quantity ?? 0; continue }
    const [title, fiscalText] = SOURCE_TEXT[c.role](c.destination_name)
    // Comisión de red con «Sumar al coste» (#532): sin efecto fiscal.
    const base = c.role === 'comision_red' && c.fiscal_event_type === 'NONE'
      ? 'Se entregan para pagar el envío. Con «Sumar al coste» no es una transmisión: su coste pasa a lo que llega.'
      : fiscalText
    // Pago de comisión en otro activo (#556): qué pasa con su valor en esta operación.
    const note = c.role === 'comision' && op ? feePaymentNote(op.operation_type, op.asset) : null
    const explanation = note ? `${base} Su valor ${note.replace(/^su valor /, '')}.` : base
    m.set(key, { key, role: c.role, title, explanation, asset: c.asset, quantity: c.quantity ?? 0, lots: [c] })
  }
  // Primero lo que tiene efecto fiscal, después lo que solo se mueve.
  return [...m.values()].sort((a, b) => Number(a.lots[0].fiscal_event_type === 'NONE') - Number(b.lots[0].fiscal_event_type === 'NONE'))
}

/** De dónde viene un lote: su operación de origen y, si no es una compra, por qué está ahí. */
export function lotOrigin(c: Pick<Consumed, 'origin'> & { lot?: Pick<Consumed['lot'], 'chain'> }): { label: string; note: string | null } {
  const op = c.origin.operation_type
  const label = opMetaOf({ operation_type: op }).label
  // El último paso de la cadena dice cómo llegó el lote a su wallet (#556).
  const kind = c.lot?.chain?.[c.lot.chain.length - 1]?.kind
  if (kind === 'reubicacion') return { label, note: 'Lo repuso el FIFO global en esa operación: conserva la fecha y el coste de su compra.' }
  if (kind === 'traspaso' || (!kind && MOVE_OPS.has(op))) return { label, note: 'Llegó por un traspaso: conserva la fecha y el coste de su compra.' }
  if (DISPOSAL_OPS.has(op)) return { label, note: 'Lo repuso el FIFO global en esa operación: conserva la fecha y el coste de su compra.' }
  return { label, note: null }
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

export function flowDestinations(fifo: Fifo): FlowDestination[] {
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
  for (const c of fifo.consumed) {
    if (MOVES.has(c.role) && fifo.opened.length > 0) continue
    const label = MOVES.has(c.role) ? `${c.role === 'traslado' ? 'Traslado' : 'Reubicado'} a ${c.destination_name ?? 'otra wallet'}` : EXIT_LABEL[c.role] ?? 'Salida'
    add({ key: `salida-${c.role}-${c.asset}`, label, kind: 'salida', quantity: c.quantity ?? 0, asset: c.asset, neutral: c.fiscal_event_type === 'NONE', role: c.role })
  }
  return [...m.values()]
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
