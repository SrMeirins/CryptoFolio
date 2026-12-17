import type { Ref } from 'react'
import { AlertTriangle, Hourglass, Loader2 } from 'lucide-react'
import type { EstadoRecalculo } from '../../api/portfolio'
import { Button, EmptyState, QueryError, Skeleton, SkeletonGroup } from '../ui'
import { textoAvance } from './textoAvance'

// Aviso global y hueco de las cifras mientras el FIFO no corresponde a los datos (#712).

type Pendiente = Exclude<EstadoRecalculo, { estado: 'ok' }>

export function AvisoRecalculo({ estado, onRecalcular, recalculando = false, botonRef }: {
  estado: Pendiente; onRecalcular: () => void; recalculando?: boolean; botonRef?: Ref<HTMLButtonElement>
}) {
  if (estado.estado === 'fallido') {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 flex-wrap px-4 py-2 bg-negative/10 border-b border-negative/20">
        <p className="flex items-center gap-2 text-xs text-negative-ink">
          <AlertTriangle size={14} aria-hidden="true" className="shrink-0" />
          No se han podido calcular tus ganancias y pérdidas. Pulsa «Recalcular las cifras» para intentarlo de nuevo.
        </p>
        <Button ref={botonRef} size="sm" loading={recalculando} onClick={onRecalcular}>Recalcular las cifras</Button>
      </div>
    )
  }
  const pct = estado.fase === 'fifo' && estado.total > 0 ? Math.floor((estado.done / estado.total) * 100) : null
  return (
    <div className="px-4 py-2 bg-brand/10 border-b border-brand/20 space-y-1.5">
      <div className="flex items-center gap-2 text-xs text-brand-ink">
        <Loader2 size={14} aria-hidden="true" className="shrink-0 animate-spin motion-reduce:animate-none" />
        <p>Recalculando tus ganancias y pérdidas, las cifras no son definitivas.</p>
      </div>
      <div className="flex items-center gap-3">
        <div role="progressbar" aria-label="Avance del recálculo" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}
          className="h-1 flex-1 rounded-full bg-overlay/10 overflow-hidden">
          <div className={`h-full bg-brand rounded-full ${pct === null ? 'refresh-bar' : 'transition-[width]'}`}
            style={pct === null ? undefined : { width: `${pct}%` }} />
        </div>
        <span className="text-xs text-fg-subtle">{textoAvance(estado)}</span>
      </div>
    </div>
  )
}

export function CifrasPendientes({ estado }: { estado: Pendiente['estado'] }) {
  const fallido = estado === 'fallido'
  return (
    <div className="rounded-xl border border-border">
      <EmptyState
        icon={fallido ? <AlertTriangle size={32} /> : <Hourglass size={32} />}
        title={fallido ? 'No se han podido calcular las cifras' : 'Cifras pendientes del recálculo'}
        description={fallido ? 'Pulsa «Recalcular las cifras» en el aviso superior.' : 'Aparecerán aquí cuando termine de calcularse con los datos actuales.'} />
    </div>
  )
}

/** Lo que las páginas pintan en lugar de sus cifras mientras no se sabe si valen (#712). */
export function CifrasOcultas({ recalculo }: {
  recalculo: { estado: EstadoRecalculo | undefined; error: unknown; reintentar: () => void }
}) {
  const { estado, error, reintentar } = recalculo
  if (estado && estado.estado !== 'ok') return <CifrasPendientes estado={estado.estado} />
  if (error) return <QueryError what="el estado de las cifras" error={error} onRetry={reintentar} className="rounded-xl border border-border" />
  return (
    <SkeletonGroup label="Cargando las cifras">
      <Skeleton className="h-40 w-full rounded-xl" />
    </SkeletonGroup>
  )
}
