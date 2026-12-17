import { formatEur } from '../../../utils/format'
import type { Operacion } from '../../../utils/operacionesTabla'

// Textos de la pérdida no computable (#708, art. 33.5 LIRPF), aparte del componente.

/** Parte de la pérdida de la operación que no computa (negativa o 0). */
export function importeNoComputable(op: Pick<Operacion, 'lotes'>): number {
  return op.lotes.reduce((t, l) => t + (l.noComputable ? l.gananciaPerdidaEur ?? 0 : 0), 0)
}

export function textoNoComputable(op: Pick<Operacion, 'tipo' | 'lotes' | 'noComputable'>): string | null {
  if (!op.noComputable) return null
  const motivo = op.tipo === 'GIFT_SENT' ? 'es una donación' : 'no está justificada'
  return `Pérdida no computable de ${formatEur(importeNoComputable(op))}: ${motivo} (art. 33.5 LIRPF), así que no resta del neto, de la compensación ni de la cuota.`
}
