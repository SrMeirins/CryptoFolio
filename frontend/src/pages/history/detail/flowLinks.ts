import type { ConsumptionRole, TransactionDetail } from '../../../api/portfolio'
import { formatAmount } from '../../../utils/format'
import { fateOf, type Fate } from './fate'
import { flowDestinations, type FlowDestination } from './fifoFlow'

// Enlaces del diagrama de flujo FIFO (#556): una tarjeta por lote del que salen
// unidades, con lo que va a cada destino. Cada enlace es una cinta del
// diagrama y un chip de la tarjeta, que es su alternativa en texto.
// Funciones puras.

type Fifo = TransactionDetail['fifo']
type Consumed = Fifo['consumed'][number]

export interface SourceFate { fate: Fate; quantity: number; destKey: string | null; label: string }

export interface FlowSource {
  /** Lote físico del que salen las unidades. */
  lotId: string
  asset: string
  wallet: string
  acquiredAt: string
  origin: Consumed['origin']
  quantity: number
  /** Coste de lo que sale de este lote, en euros. */
  cost: number
  /** Resultado de lo que tiene efecto fiscal; null si nada lo tiene. */
  result: number | null
  consumed: Consumed[]
  fates: SourceFate[]
}

const SHORT: Partial<Record<ConsumptionRole, string>> = {
  comision_red: 'comisión de red', venta: 'vendidas', permuta: 'entregadas', comision: 'pago de comisión', perdida: 'perdidas',
  donacion: 'donadas', devolucion_margen: 'devolución del préstamo', intereses_margen: 'intereses de margen',
}

const MOVES: ReadonlySet<ConsumptionRole> = new Set(['traslado', 'reubicacion'])

/** Clave del destino de un consumo en `flowDestinations`; null si no tiene tarjeta propia. */
export function destKeyOf(c: Consumed, fifo: Fifo, dests: readonly FlowDestination[]): string | null {
  const keys = new Set(dests.map(d => d.key))
  let key: string
  if (MOVES.has(c.role) && fifo.opened.length > 0) {
    const relocatedTo = new Set(fifo.consumed.filter(x => x.role === 'reubicacion' && x.destination_name).map(x => x.destination_name))
    const kind = c.destination_name && relocatedTo.has(c.destination_name) ? 'reubicacion' : 'traslado'
    key = `${kind}-${c.destination_name ?? ''}-${c.asset}`
  } else key = `salida-${c.role}-${c.asset}`
  return keys.has(key) ? key : null
}

function fateLabel(c: Consumed, quantity: number): string {
  const q = formatAmount(quantity, 8)
  if (MOVES.has(c.role)) return c.destination_name ? `${q} a ${c.destination_name}` : `${q} se mueven`
  return `${q} ${SHORT[c.role] ?? 'salen'}`
}

/** Tarjetas de «Salen de»: los lotes en el orden del FIFO, cada uno con sus destinos. */
export function flowSources(fifo: Fifo): FlowSource[] {
  const dests = flowDestinations(fifo)
  const m = new Map<string, FlowSource>()
  for (const c of fifo.consumed) {
    const q = c.quantity ?? 0
    const s = m.get(c.lot_id) ?? {
      lotId: c.lot_id, asset: c.asset, wallet: c.wallet_name, acquiredAt: c.opened_at, origin: c.origin,
      quantity: 0, cost: 0, result: null, consumed: [], fates: [],
    }
    s.quantity += q
    s.cost += c.cost_eur ?? 0
    if (c.fiscal_event_type !== 'NONE') s.result = (s.result ?? 0) + (c.gain_loss_eur ?? 0)
    s.consumed.push(c)
    const fate = fateOf(c)
    const destKey = destKeyOf(c, fifo, dests)
    const prev = s.fates.find(f => f.destKey === destKey && f.fate === fate)
    if (prev) { prev.quantity += q; prev.label = fateLabel(c, prev.quantity) }
    else s.fates.push({ fate, quantity: q, destKey, label: fateLabel(c, q) })
    m.set(c.lot_id, s)
  }
  return [...m.values()]
}

/** Destino de una tarjeta de «Van a»: lote nuevo, solo se mueve o sale con efecto fiscal. */
export function destFate(d: Pick<FlowDestination, 'kind' | 'neutral'>): Fate {
  return d.kind === 'nuevo' ? 'new' : d.neutral ? 'move' : 'tax'
}
