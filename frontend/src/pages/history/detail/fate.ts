// Destino de las unidades (#556): el mismo código en la cabecera, el flujo FIFO
// y la vida del lote. Sin efecto fiscal va con trama, una transmisión en ámbar
// y lo que entra como lote nuevo en azul. Nunca solo el color: cada uso lleva
// también su texto. Verde y rojo quedan para el resultado.

export type Fate = 'move' | 'tax' | 'new'

export const FATE_LABEL: Record<Fate, string> = {
  move: 'Sin efecto fiscal',
  tax: 'Con efecto fiscal',
  new: 'Lote nuevo',
}

/** Relleno de un segmento de barra o de una cinta del diagrama. */
export const FATE_FILL: Record<Fate, string> = {
  move: 'fx-hatch',
  tax: 'bg-warning',
  new: 'bg-info',
}

/** Relleno de una cinta SVG; la trama de lo neutro la pinta el propio SVG con un patrón. */
export const FATE_SVG_FILL: Record<Exclude<Fate, 'move'>, string> = {
  tax: 'fill-warning/55',
  new: 'fill-info/55',
}

/** Chip con el color del destino y su texto legible en ambos temas. */
export const FATE_CHIP: Record<Fate, string> = {
  move: 'border-dashed border-border text-fg-muted',
  tax: 'border-warning/40 bg-warning/10 text-warning-ink',
  new: 'border-info/40 bg-info/10 text-info-ink',
}

/** Destino de un consumo: con efecto fiscal es transmisión; sin él, solo se mueve. */
export function fateOf(c: { fiscal_event_type: 'GAIN' | 'LOSS' | 'NONE' | 'NO_COMPUTABLE' }): Fate {
  return c.fiscal_event_type === 'NONE' ? 'move' : 'tax'
}
