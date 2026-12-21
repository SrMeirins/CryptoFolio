import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { portfolioApi } from '../../api/portfolio'
import { Notice, QueryError } from '../../components/ui'
import { ListaSinPrecio } from './AvisoSinPrecio'
import { FISCAL_STALE_TIME } from './constants'
import { efectoDeficit, tituloDeficit } from './deficits'

const FOCO = 'rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand'
const ENLACE = `text-brand-ink underline underline-offset-2 hover:no-underline ${FOCO}`

/**
 * Aviso de Fiscal (#709): operaciones del ejercicio que transmitieron más de lo
 * que había en lotes. No bloquea nada; enseña el efecto en el resultado y, a
 * petición, la lista con su enlace a Historial. Sin déficits no aparece.
 */
export function AvisoDeficit({ year, total, costeCero = 0 }: { year: number; total: number; costeCero?: number }) {
  const [abierto, setAbierto] = useState(false)
  const listaId = useId()
  const q = useQuery({
    queryKey: ['fiscal-deficits', year] as const,
    queryFn: () => portfolioApi.getFiscalDeficits(year),
    enabled: abierto && total > 0,
    staleTime: FISCAL_STALE_TIME,
  })
  if (!(total > 0)) return null
  return (
    <Notice tipo="aviso" title={tituloDeficit(total)} action={
      <button type="button" aria-expanded={abierto} aria-controls={listaId} onClick={() => setAbierto(a => !a)}
        className={`text-warning-ink hover:underline font-medium ${FOCO}`}>
        {abierto ? 'Ocultar las operaciones' : 'Ver las operaciones'}
      </button>
    }>
      <p>
        {efectoDeficit(total, costeCero, year)} Suele faltar importar operaciones anteriores o de otra wallet: revísalas en Historial e impórtalas en{' '}
        <Link to="/import" className={ENLACE}>Importación</Link>. Cómo se computa esa parte se elige en{' '}
        <Link to="/settings?tab=fiscal" className={ENLACE}>Ajustes, sección Fiscal</Link>.
      </p>
      {abierto && (
        q.isLoading ? <p id={listaId} role="status">Cargando las operaciones…</p>
          : q.isError ? <div id={listaId}><QueryError what="las operaciones con lotes insuficientes" error={q.error} onRetry={() => void q.refetch()} /></div>
            : <ListaSinPrecio id={listaId} operaciones={q.data ?? []} etiqueta="Operaciones con lotes insuficientes" />
      )}
    </Notice>
  )
}
