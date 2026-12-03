import { CheckCircle2 } from 'lucide-react'
import type { PreviewResult } from './types'

// Retiradas que completará el lote (#659): las de los retiros nuevos del lote que encuentran su
// retirada más los retiros ya importados que se completan. Antes solo se veía tras confirmar.
export function retiradasQueCompleta(preview: Pick<PreviewResult, 'retiradas' | 'existentes'>): number {
  return (preview.retiradas?.emparejadas ?? 0) + (preview.existentes?.length ?? 0)
}

export function RecuentoRetiradas({ preview }: { preview: Pick<PreviewResult, 'retiradas' | 'existentes'> }) {
  const n = retiradasQueCompleta(preview)
  return (
    <p className="flex items-center gap-2 rounded-xl border border-positive/30 bg-positive/5 px-4 py-2.5 text-sm text-fg-muted" role="status">
      <CheckCircle2 size={14} className="text-positive shrink-0" aria-hidden="true" />
      <span>
        Este lote completará <span className="text-fg font-medium">{n} {n === 1 ? 'retirada' : 'retiradas'}</span> con dirección, red y hash.
      </span>
    </p>
  )
}
