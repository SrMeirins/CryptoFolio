import { Info } from 'lucide-react'

// Activos en cartera sin ninguna cotización (#838): el P&L los valora a 0 € en
// lugar de quedarse esperando su precio. Mismo criterio que Fiscal (#706).
export function AvisoSinPrecio({ activos }: { activos: readonly string[] | undefined }) {
  if (!activos?.length) return null
  return (
    <p role="status" data-testid="aviso-sin-precio" className="flex items-start gap-1.5 text-[11px] text-fg-muted">
      <Info size={12} className="mt-0.5 shrink-0 text-warning-ink" aria-hidden="true" />
      <span>
        Sin precio de mercado: <span className="mono text-fg">{activos.join(', ')}</span>. Se valoran a 0 € en estas cifras.
      </span>
    </p>
  )
}
