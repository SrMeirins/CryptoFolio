import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { portfolioApi } from '../../api/portfolio'
import { Notice, QueryError } from '../../components/ui'
import { OP_META } from '../../constants/operations'
import { formatNumber } from '../../utils/format'
import { formatFiscalDate } from '../../utils/fiscalTable'
import { FISCAL_STALE_TIME } from './constants'
import { MAX_SIN_PRECIO, tituloRendimientosSinPrecio, tituloSinPrecio } from './sinPrecio'
import type { OperacionSinPrecio } from './types'

const FOCO = 'rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand'
// Al menos 24 px de alto en móvil (WCAG 2.5.8).
const ENLACE = `inline-flex items-center min-h-6 text-brand-ink hover:underline ${FOCO}`

/** Lista de operaciones afectadas, cada una enlazada a su fila de Historial. */
export function ListaSinPrecio({ operaciones, id, etiqueta = 'Operaciones valoradas sin precio' }: { operaciones: readonly OperacionSinPrecio[]; id?: string; etiqueta?: string }) {
  return (
    <div id={id} className="space-y-1">
      <ul aria-label={etiqueta} className="list-disc pl-5 space-y-0.5">
        {operaciones.slice(0, MAX_SIN_PRECIO).map(o => {
          const tipo = OP_META[o.tipo]?.label ?? o.tipo
          return (
            <li key={o.id}>
              <Link to={`/history?tx=${encodeURIComponent(o.id)}`} className={ENLACE}
                aria-label={`Ver en Historial: ${tipo} de ${o.activos.join(', ')} del ${formatFiscalDate(o.fecha)}`}>
                {/* Un solo hijo: en inline-flex se perderían los espacios entre trozos. */}
                <span>{formatFiscalDate(o.fecha)}, {tipo}, <span className="mono">{o.activos.join(', ')}</span></span>
              </Link>
            </li>
          )
        })}
      </ul>
      {operaciones.length > MAX_SIN_PRECIO && <p>Y {formatNumber(operaciones.length - MAX_SIN_PRECIO, 0)} más.</p>}
    </div>
  )
}

/**
 * Aviso de Fiscal (#706): operaciones del ejercicio valoradas a 0 € porque no
 * había precio de mercado. No bloquea nada; enseña el recuento y, a petición,
 * la lista de operaciones con su enlace a Historial. Sin pendientes no aparece.
 */
export function AvisoSinPrecio({ year, total, rendimientos = 0 }: { year: number; total: number; rendimientos?: number }) {
  // Solo rendimientos sin precio (#707): no se valoran a 0 €, no suman; su precio se indica en Importación.
  const soloRendimientos = rendimientos > 0 && rendimientos >= total
  const [abierto, setAbierto] = useState(false)
  const listaId = useId()
  const q = useQuery({
    queryKey: ['fiscal-sin-precio', year] as const,
    queryFn: () => portfolioApi.getFiscalSinPrecio(year),
    enabled: abierto && total > 0,
    staleTime: FISCAL_STALE_TIME,
  })
  if (!(total > 0)) return null
  return (
    <Notice tipo="aviso" title={soloRendimientos ? tituloRendimientosSinPrecio(total) : tituloSinPrecio(total)} action={
      <button type="button" aria-expanded={abierto} aria-controls={listaId} onClick={() => setAbierto(a => !a)}
        className="text-warning-ink hover:underline font-medium rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
        {abierto ? 'Ocultar las operaciones' : 'Ver las operaciones'}
      </button>
    }>
      {soloRendimientos ? (
        <p>
          No hay precio de mercado de esa fecha, así que no suman en las cifras de {year} hasta que indiques su precio en{' '}
          <Link to="/import" className={`text-brand-ink underline underline-offset-2 hover:no-underline ${FOCO}`}>Importación</Link>.
        </p>
      ) : (
        <p>
          Ninguna fuente tenía su precio de mercado o falló la conexión, así que las cifras de {year} son provisionales.
          Cuando haya conexión, recalcula el FIFO en{' '}
          {/* Subrayado: dentro del texto no basta el color (WCAG 1.4.1, axe link-in-text-block). */}
          <Link to="/settings?tab=datos" className={`text-brand-ink underline underline-offset-2 hover:no-underline ${FOCO}`}>Ajustes, Datos, Mantenimiento</Link>
          {' '}o indica el precio en cada operación
          {rendimientos > 0 ? <>; el {rendimientos === 1 ? 'del rendimiento sin precio' : `de los ${formatNumber(rendimientos, 0)} rendimientos sin precio`}, en{' '}
            <Link to="/import" className={`text-brand-ink underline underline-offset-2 hover:no-underline ${FOCO}`}>Importación</Link></> : null}.
        </p>
      )}
      {abierto && (
        q.isLoading ? <p id={listaId} role="status">Cargando las operaciones…</p>
          : q.isError ? <div id={listaId}><QueryError what="las operaciones sin precio" error={q.error} onRetry={() => void q.refetch()} /></div>
            : <ListaSinPrecio id={listaId} operaciones={q.data ?? []} />
      )}
    </Notice>
  )
}
