import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { portfolioApi } from '../../api/portfolio'
import { Notice } from '../../components/ui'
import { OP_META } from '../../constants/operations'
import { formatNumber } from '../../utils/format'
import { formatFiscalDate } from '../../utils/fiscalTable'
import { FISCAL_STALE_TIME } from './constants'
import { MAX_SIN_PRECIO, tituloSinPrecio } from './sinPrecio'
import type { OperacionSinPrecio } from './types'

const ENLACE = 'text-brand-ink hover:underline rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand'

/** Lista de operaciones afectadas, cada una enlazada a su fila de Historial. */
export function ListaSinPrecio({ operaciones, id }: { operaciones: readonly OperacionSinPrecio[]; id?: string }) {
  return (
    <div id={id} className="space-y-1">
      <ul aria-label="Operaciones valoradas sin precio" className="list-disc pl-5 space-y-0.5">
        {operaciones.slice(0, MAX_SIN_PRECIO).map(o => {
          const tipo = OP_META[o.tipo]?.label ?? o.tipo
          return (
            <li key={o.id}>
              <Link to={`/history?tx=${encodeURIComponent(o.id)}`} className={ENLACE}
                aria-label={`Ver en Historial: ${tipo} de ${o.activos.join(', ')} del ${formatFiscalDate(o.fecha)}`}>
                {formatFiscalDate(o.fecha)}, {tipo}, <span className="mono">{o.activos.join(', ')}</span>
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
export function AvisoSinPrecio({ year, total }: { year: number; total: number }) {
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
    <Notice tipo="aviso" title={tituloSinPrecio(total)} action={
      <button type="button" aria-expanded={abierto} aria-controls={listaId} onClick={() => setAbierto(a => !a)}
        className="text-warning-ink hover:underline font-medium rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
        {abierto ? 'Ocultar las operaciones' : 'Ver las operaciones'}
      </button>
    }>
      <p>
        Ninguna fuente tenía su precio de mercado o falló la conexión, así que las cifras de {year} son provisionales.
        Cuando haya conexión, recalcula el FIFO (Ajustes, Datos, Mantenimiento) o indica el precio en cada operación.
      </p>
      {abierto && (
        q.isLoading ? <p id={listaId}>Cargando las operaciones...</p>
          : q.isError ? <p id={listaId}>No se pudieron cargar las operaciones.</p>
            : <ListaSinPrecio id={listaId} operaciones={q.data ?? []} />
      )}
    </Notice>
  )
}
