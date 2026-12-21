import { formatEur } from '../../../utils/format'
import type { Operacion } from '../../../utils/operacionesTabla'

// Textos de la pérdida no computable (#708, art. 33.5 LIRPF), aparte del componente.

/** Parte de la pérdida de la operación que no computa (negativa o 0). */
export function importeNoComputable(op: Pick<Operacion, 'lotes'>): number {
  return op.lotes.reduce((t, l) => t + (l.noComputable ? l.gananciaPerdidaEur ?? 0 : 0), 0)
}

/** Nota de la operación: una sola vez el importe y el motivo; el resto de la fila solo dice «no computa». */
export function textoNoComputable(op: Pick<Operacion, 'tipo' | 'lotes' | 'noComputable'>): string | null {
  if (!op.noComputable) return null
  const motivo = op.tipo === 'GIFT_SENT' ? 'la pérdida de una donación' : 'una pérdida sin justificar'
  return `${formatEur(importeNoComputable(op))} no computa: es ${motivo} (art. 33.5 LIRPF).`
}

/**
 * Etiqueta de la fila principal (#708): «no computa» si todos sus lotes son no
 * computables, «parte no computa» si solo algunos; null si computa entera.
 */
export function etiquetaNoComputa(op: Pick<Operacion, 'lotes'>): string | null {
  const nc = op.lotes.filter(l => l.noComputable).length
  if (nc === 0) return null
  return nc === op.lotes.length ? 'no computa' : 'parte no computa'
}
