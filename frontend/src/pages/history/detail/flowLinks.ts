import type { ConsumptionRole, TransactionDetail } from '../../../api/portfolio'
import { formatAmount } from '../../../utils/format'
import { fateOf, type Fate } from './fate'
import { flowDestinationIndex, type FlowDestination } from './fifoFlowModel'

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
  /** Parte sin lote computada con coste 0 (#709): no hay compra que enseñar. */
  sinLote: boolean
  fates: SourceFate[]
}

const SHORT: Partial<Record<ConsumptionRole, string>> = {
  comision_red: 'comisión de red', venta: 'vendidas', permuta: 'entregadas', comision: 'pago de comisión', perdida: 'perdidas',
  donacion: 'donadas', devolucion_margen: 'devolución del préstamo', intereses_margen: 'intereses de margen',
}

const MOVES: ReadonlySet<ConsumptionRole> = new Set(['traslado', 'reubicacion'])

/** Texto del chip: «1,5 a Fría», «0,01 comisión de red»; con varias wallets de destino, lo dice. */
function fateLabel(c: Consumed, quantity: number, places: ReadonlySet<string>): string {
  const q = formatAmount(quantity, 8)
  if (!MOVES.has(c.role)) return `${q} ${SHORT[c.role] ?? 'salen'}`
  if (places.size > 1) return `${q} a varias wallets`
  return c.destination_name ? `${q} a ${c.destination_name}` : `${q} a otra wallet`
}

interface Building extends SourceFate { places: Set<string> }

/** Tarjetas de «Salen de»: los lotes en el orden del FIFO, cada uno con sus destinos. */
export function flowSources(fifo: Fifo): FlowSource[] {
  const { keyOf } = flowDestinationIndex(fifo)
  const m = new Map<string, FlowSource & { building: Building[] }>()
  for (const c of fifo.consumed) {
    const q = c.quantity ?? 0
    const s = m.get(c.lot_id) ?? {
      lotId: c.lot_id, asset: c.asset, wallet: c.wallet_name, acquiredAt: c.opened_at, origin: c.origin,
      quantity: 0, cost: 0, result: null, consumed: [], sinLote: c.sin_lote === true, fates: [], building: [],
    }
    s.quantity += q
    s.cost += c.cost_eur ?? 0
    if (c.fiscal_event_type !== 'NONE') s.result = (s.result ?? 0) + (c.gain_loss_eur ?? 0)
    s.consumed.push(c)
    const fate = fateOf(c)
    const destKey = keyOf.get(c.id) ?? null
    const prev = s.building.find(f => f.destKey === destKey && f.fate === fate)
    const f = prev ?? { fate, quantity: 0, destKey, label: '', places: new Set<string>() }
    f.quantity += q
    if (c.destination_name) f.places.add(c.destination_name)
    f.label = fateLabel(c, f.quantity, f.places)
    if (!prev) s.building.push(f)
    m.set(c.lot_id, s)
  }
  return [...m.values()].map(({ building, ...s }) => ({ ...s, fates: building.map(f => ({ fate: f.fate, quantity: f.quantity, destKey: f.destKey, label: f.label })) }))
}

/** Destino de una tarjeta de «Van a»: lote nuevo, solo se mueve o sale con efecto fiscal. */
export function destFate(d: Pick<FlowDestination, 'kind' | 'neutral'>): Fate {
  return d.kind === 'nuevo' ? 'new' : d.neutral ? 'move' : 'tax'
}
