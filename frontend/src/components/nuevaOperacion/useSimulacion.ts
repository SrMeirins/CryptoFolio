import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { portfolioApi, type ManualTxPreview, type OperationType, type Transaction } from '../../api/portfolio'
import { useDebounce } from '../../hooks/useDebounce'
import { buildTxData } from '../manualTxData'

/**
 * Datos vivos del paso 2 (#551): la simulación del motor FIFO con lo escrito
 * (se pide con el formulario completo, tras una pausa al teclear) y el saldo del
 * activo que sale de la wallet elegida.
 */
export function useSimulacion({ tipo, campos, completo, activa, original }: {
  tipo: OperationType | null
  /** Campos ya preparados como al guardar (los del tipo y el precio del día). */
  campos: Record<string, unknown>
  completo: boolean
  activa: boolean
  original?: Transaction
}) {
  const payload = tipo && completo && activa
    ? { ...buildTxData({ operationTypeId: tipo.id, fields: campos }, original), editId: original?.id }
    : null
  const clave = useDebounce(payload ? JSON.stringify(payload) : null, 600)

  const simulacion = useQuery<ManualTxPreview>({
    queryKey: ['nueva-operacion-simulacion', clave],
    queryFn: () => portfolioApi.previewManualTx(JSON.parse(clave as string) as Record<string, unknown>),
    enabled: clave !== null && payload !== null,
    staleTime: 0,
    gcTime: 60_000,
    retry: false,
    // Mientras se recalcula se sigue viendo el último valor, atenuado, en vez de parpadear.
    placeholderData: keepPreviousData,
  })

  const obsoleta = clave !== (payload ? JSON.stringify(payload) : null)
  return {
    preview: payload && !simulacion.isError ? simulacion.data ?? null : null,
    calculando: !!payload && (obsoleta || simulacion.isFetching),
  }
}
