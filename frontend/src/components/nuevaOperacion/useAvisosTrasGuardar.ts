import { useQuery } from '@tanstack/react-query'
import { portfolioApi } from '../../api/portfolio'
import { useRecalculo } from '../../hooks/useRecalculo'

/**
 * Pantalla final de «Nueva operación» (#713): el guardado no espera al FIFO.
 * Mientras se recalcula, «en-curso»; al terminar, los avisos de la operación
 * guardada (comisión mayor que lo cobrado, #704; sin precio, #706).
 */
export function useAvisosTrasGuardar(txId: string | null): { estado: 'en-curso' | 'fallido' | 'ok'; avisos: string[] } {
  const { estado } = useRecalculo()
  const listo = estado?.estado === 'ok'
  // consulta de fondo (#498): sin ella la pantalla final sale igual, solo sin avisos.
  const avisosQ = useQuery({
    queryKey: ['fifo-avisos', txId],
    queryFn: () => portfolioApi.getAvisosOperacion(txId as string),
    enabled: listo && txId !== null,
  })
  if (estado?.estado === 'fallido') return { estado: 'fallido', avisos: [] }
  if (!listo) return { estado: 'en-curso', avisos: [] }
  return { estado: 'ok', avisos: avisosQ.data?.avisos ?? [] }
}
