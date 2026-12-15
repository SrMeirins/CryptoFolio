import { AlertTriangle, Hourglass, Loader2 } from 'lucide-react'
import type { EstadoRecalculo } from '../../api/portfolio'
import { Button, EmptyState } from '../ui'
import { textoAvance } from './textoAvance'

// Aviso global y hueco de las cifras mientras el FIFO no corresponde a los datos (#712).

type Pendiente = Exclude<EstadoRecalculo, { estado: 'ok' }>

export function AvisoRecalculo({ estado, onRecalcular }: { estado: Pendiente; onRecalcular: () => void }) {
  if (estado.estado === 'fallido') {
    return (
      <div role="alert" className="shrink-0 flex items-center justify-between gap-3 flex-wrap px-4 py-2 bg-negative/10 border-b border-negative/20">
        <p className="flex items-center gap-2 text-xs text-negative-ink">
          <AlertTriangle size={14} aria-hidden="true" className="shrink-0" />
          El recálculo no ha terminado: las cifras de ganancias y pérdidas no están disponibles.
        </p>
        <Button size="sm" onClick={onRecalcular}>Recalcular</Button>
      </div>
    )
  }
  const pct = estado.fase === 'fifo' && estado.total > 0 ? Math.floor((estado.done / estado.total) * 100) : null
  return (
    <div className="shrink-0 px-4 py-2 bg-brand/10 border-b border-brand/20 space-y-1.5">
      <div role="status" className="flex items-center gap-2 text-xs text-brand-ink">
        <Loader2 size={14} aria-hidden="true" className="shrink-0 animate-spin motion-reduce:animate-none" />
        <p>Recalculando tus ganancias y pérdidas, las cifras no son definitivas.</p>
      </div>
      <div className="flex items-center gap-3">
        <div role="progressbar" aria-label="Avance del recálculo" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}
          className="h-1 flex-1 rounded-full bg-overlay/10 overflow-hidden">
          <div className={`h-full bg-brand rounded-full transition-[width] ${pct === null ? 'w-1/3 animate-pulse' : ''}`}
            style={pct === null ? undefined : { width: `${pct}%` }} />
        </div>
        <span className="text-xs text-fg-subtle">{textoAvance(estado)}</span>
      </div>
    </div>
  )
}

export function CifrasPendientes() {
  return (
    <div className="rounded-xl border border-border">
      <EmptyState icon={<Hourglass size={32} />} title="Cifras pendientes del recálculo"
        description="Aparecerán aquí cuando termine de calcularse con los datos actuales." />
    </div>
  )
}

