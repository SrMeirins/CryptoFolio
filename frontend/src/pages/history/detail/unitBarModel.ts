import type { TransactionDetail } from '../../../api/portfolio'
import { formatAmount } from '../../../utils/format'
import { fateOf, type Fate } from './fate'

// Barra de unidades de la cabecera del detalle (#556): qué pasa con las
// unidades que mueve la operación, un tramo por destino. Funciones puras.

export interface BarSegment { fate: Fate; quantity: number; label: string }
export interface UnitBarModel { title: string; asset: string; segments: BarSegment[] }

/**
 * Proporción de cada tramo con un mínimo visible: una comisión de 0,01 junto a
 * 2,5 unidades no desaparece. La cifra exacta va en la leyenda. Suman 1.
 */
export function segmentShares(quantities: readonly number[], min = 0.04): number[] {
  const total = quantities.reduce((s, q) => s + Math.max(q, 0), 0)
  if (total <= 0) return quantities.map(() => 1 / Math.max(quantities.length, 1))
  const raw = quantities.map(q => Math.max(Math.max(q, 0) / total, min))
  const sum = raw.reduce((s, x) => s + x, 0)
  return raw.map(x => x / sum)
}

const ROLE_LABEL: Partial<Record<string, string>> = {
  traslado: 'Traspasadas', reubicacion: 'Reubicadas por el FIFO global', comision_red: 'Comisión de red', venta: 'Vendidas',
  permuta: 'Entregadas en la permuta', comision: 'Pago de comisión', perdida: 'Perdidas', donacion: 'Donadas',
  devolucion_margen: 'Devolución del préstamo', intereses_margen: 'Intereses de margen',
}

type Fifo = TransactionDetail['fifo']

/** Barras de la operación: una por activo que sale y una por activo que entra en un lote nuevo. */
export function unitBars(fifo: Fifo): UnitBarModel[] {
  const out = new Map<string, Map<string, BarSegment>>()
  for (const c of fifo.consumed) {
    const fate = fateOf(c)
    const label = `${ROLE_LABEL[c.role] ?? 'Salen'}${(c.role === 'traslado' || c.role === 'reubicacion') && c.destination_name ? ` a ${c.destination_name}` : ''}`
    const segs = out.get(c.asset) ?? new Map<string, BarSegment>()
    const key = `${fate}-${label}`
    const prev = segs.get(key)
    if (prev) prev.quantity += c.quantity ?? 0
    else segs.set(key, { fate, quantity: c.quantity ?? 0, label })
    out.set(c.asset, segs)
  }
  const bars: UnitBarModel[] = [...out].map(([asset, segs]) => {
    // Primero lo que solo se mueve, después lo que tiene efecto fiscal: así la comisión queda al final.
    const segments = [...segs.values()].sort((a, b) => Number(a.fate === 'tax') - Number(b.fate === 'tax'))
    const total = segments.reduce((s, x) => s + x.quantity, 0)
    return { title: `Qué pasa con las ${formatAmount(total, 8)} ${asset} que salen`, asset, segments }
  })
  const fresh = new Map<string, { quantity: number; wallet: string }>()
  for (const l of fifo.opened) {
    if (l.source) continue
    const prev = fresh.get(l.asset)
    fresh.set(l.asset, { quantity: (prev?.quantity ?? 0) + (l.quantity_original ?? 0), wallet: l.wallet_name })
  }
  // Lo que entra va primero: en una compra es lo principal; lo que sale es la comisión.
  const entering: UnitBarModel[] = []
  for (const [asset, f] of fresh) {
    entering.push({ title: `Entran ${formatAmount(f.quantity, 8)} ${asset}`, asset, segments: [{ fate: 'new', quantity: f.quantity, label: `Lote nuevo en ${f.wallet}` }] })
  }
  return [...entering, ...bars]
}
