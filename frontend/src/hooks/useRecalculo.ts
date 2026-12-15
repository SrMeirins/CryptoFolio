import { useQuery, type QueryClient } from '@tanstack/react-query'
import { portfolioApi, type EstadoRecalculo } from '../api/portfolio'

const CLAVE = 'fifo-estado'

/**
 * Estado del recálculo (#712). Al dejar de estar pendiente recarga todo antes de
 * darlo por bueno, para que las páginas no pinten los datos vacíos anteriores.
 */
export async function consultarRecalculo(queryClient: QueryClient): Promise<EstadoRecalculo> {
  const antes = queryClient.getQueryData<EstadoRecalculo>([CLAVE])
  const estado = await portfolioApi.getRecalculo()
  if (estado.estado === 'ok' && antes && antes.estado !== 'ok') {
    await queryClient.invalidateQueries({ predicate: q => q.queryKey[0] !== CLAVE, refetchType: 'all' })
  }
  return estado
}

export function useRecalculo() {
  // consulta de fondo (#498): sin respuesta no se sabe si hay recálculo y cada página trata sus propios fallos.
  const { data } = useQuery({
    queryKey: [CLAVE],
    queryFn: ({ client }) => consultarRecalculo(client),
    refetchInterval: q => (q.state.data && q.state.data.estado !== 'ok' ? 1500 : 15_000),
  })
  return { estado: data, pendiente: data !== undefined && data.estado !== 'ok' }
}
