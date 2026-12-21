import { useQuery, type QueryClient } from '@tanstack/react-query'
import { portfolioApi, type EstadoRecalculo } from '../api/portfolio'

const CLAVE = 'fifo-estado'

/**
 * Estado del recálculo (#712). Al dejar de estar pendiente reinicia el resto de
 * consultas: las páginas pasan a cargar en lugar de pintar los datos vacíos
 * anteriores. No espera a que terminen: una consulta lenta no retiene el aviso.
 */
export async function consultarRecalculo(queryClient: QueryClient): Promise<EstadoRecalculo> {
  const antes = queryClient.getQueryData<EstadoRecalculo>([CLAVE])
  const estado = await portfolioApi.getRecalculo()
  if (estado.estado === 'ok' && antes && antes.estado !== 'ok') {
    void queryClient.resetQueries({ predicate: q => q.queryKey[0] !== CLAVE })
  }
  return estado
}

/**
 * Tras una escritura que recalcula en segundo plano (#713): el aviso pasa a «en
 * curso» al momento, sin esperar al sondeo, y al volver a «ok» las páginas se
 * recargan con las cifras nuevas (ver `consultarRecalculo`).
 */
export function recalculoProgramado(queryClient: QueryClient): void {
  queryClient.setQueryData<EstadoRecalculo>([CLAVE], { estado: 'en-curso', fase: 'precios', done: 0, total: 0 })
  void queryClient.invalidateQueries({ queryKey: [CLAVE] })
}

/** True si la última respuesta conocida es un recálculo en marcha: restaurar y deshacer esperan. */
export function recalculoEnCurso(queryClient: QueryClient): boolean {
  return queryClient.getQueryData<EstadoRecalculo>([CLAVE])?.estado === 'en-curso'
}

export function useRecalculo() {
  // consulta de fondo (#498): el aviso global no la necesita; las páginas pintan su fallo con CifrasOcultas.
  const { data, error, isError, refetch } = useQuery({
    queryKey: [CLAVE],
    queryFn: ({ client }) => consultarRecalculo(client),
    refetchInterval: q => (q.state.data && q.state.data.estado !== 'ok' ? 1500 : 15_000),
  })
  return {
    estado: data,
    enCurso: data?.estado === 'en-curso',
    // Sin respuesta tampoco se sabe si las cifras valen: ni ceros ni vacíos.
    ocultar: data?.estado !== 'ok',
    error: data === undefined && isError ? error : null,
    /** La última consulta falló: `estado` puede estar anticuado. */
    sinRespuesta: isError,
    reintentar: () => void refetch(),
  }
}
