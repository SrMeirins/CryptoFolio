import type { Fate } from './fate'

// Geometría de las cintas del diagrama de flujo FIFO (#556): de cada lote a
// su destino, con un grosor según la cantidad. Las cintas de un mismo lote se
// apilan centradas en su tarjeta, y las que llegan a un destino, en su
// cabecera. Función pura: recibe las cajas medidas y devuelve los trazados.

export interface Box { top: number; height: number }
export interface RibbonLink { from: string; to: string; quantity: number; fate: Fate }
export interface Ribbon { key: string; d: string; fate: Fate }

const MIN = 4
const MAX = 22
const GAP = 2
/** Altura de la cabecera de una tarjeta de destino: ahí llegan las cintas. */
const HEAD = 34

export function ribbonThickness(quantity: number, max: number): number {
  return max > 0 ? Math.max(MIN, (MAX * quantity) / max) : MIN
}

export function ribbonPaths(src: Readonly<Record<string, Box>>, dst: Readonly<Record<string, Box>>,
  links: readonly RibbonLink[], width: number): Ribbon[] {
  const drawn = links.filter(l => src[l.from]?.height && dst[l.to]?.height)
  const qmax = Math.max(0, ...drawn.map(l => l.quantity))
  const th = (l: RibbonLink) => ribbonThickness(l.quantity, qmax)
  const total = (pick: (l: RibbonLink) => string, id: string) => drawn.filter(l => pick(l) === id).reduce((s, l) => s + th(l) + GAP, -GAP)
  const yOut = new Map<string, number>()
  const yIn = new Map<string, number>()
  const mid = width / 2
  return drawn.map(l => {
    const s = src[l.from]
    const t = dst[l.to]
    const h = th(l)
    const y1 = yOut.get(l.from) ?? s.top + s.height / 2 - total(x => x.from, l.from) / 2
    const y2 = yIn.get(l.to) ?? t.top + Math.min(t.height / 2, HEAD) - total(x => x.to, l.to) / 2
    yOut.set(l.from, y1 + h + GAP)
    yIn.set(l.to, y2 + h + GAP)
    const r = (n: number) => Math.round(n * 10) / 10
    const d = `M0 ${r(y1)} C${mid} ${r(y1)} ${mid} ${r(y2)} ${width} ${r(y2)} L${width} ${r(y2 + h)} C${mid} ${r(y2 + h)} ${mid} ${r(y1 + h)} 0 ${r(y1 + h)} Z`
    return { key: `${l.from}-${l.to}-${l.fate}`, d, fate: l.fate }
  })
}
