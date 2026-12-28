import { Link } from 'react-router-dom'
import { Notice } from './ui'

// Activos en cartera sin ninguna cotización (#838): el P&L los valora a 0 € en
// lugar de quedarse esperando su precio. Mismo criterio que Fiscal (#706).
// Con muchos activos se nombran los primeros y se resume el resto.
const MAX_NOMBRADOS = 5

export function AvisoSinPrecio({ activos }: { activos: readonly string[] | undefined }) {
  if (!activos?.length) return null
  const nombrados = activos.slice(0, MAX_NOMBRADOS)
  const resto = activos.length - nombrados.length
  return (
    <div data-testid="aviso-sin-precio" className="mb-3">
      <Notice tipo="aviso" compact role="status"
        action={<Link to="/settings?tab=assets" className="text-brand-ink hover:underline whitespace-nowrap">Configurar precio</Link>}>
        Sin precio de mercado: <span className="mono text-fg">{nombrados.join(', ')}</span>
        {resto > 0 && ` y ${resto} más`}. Se valoran a 0&nbsp;€ en estas cifras.
      </Notice>
    </div>
  )
}
