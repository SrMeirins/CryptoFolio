import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { portfolioApi, type ManualTxPreview, type OperationType, type Transaction } from '../../api/portfolio'
import { useDebounce } from '../../hooks/useDebounce'
import { buildTxData } from '../manualTxData'
import { campoDeSalida } from './tiposOperacion'

/**
 * Datos vivos del paso 2 (#551): la simulación del motor FIFO con lo escrito
 * (se pide con el formulario completo, tras una pausa al teclear) y el saldo del
 * activo que sale de la wallet elegida.
 */
export function useSimulacion({ tipo, campos, completo, activa, original }: {
  tipo: OperationType | null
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

  const salida = tipo ? campoDeSalida(tipo) : null
  const activo = salida && typeof campos[salida.asset] === 'string' ? (campos[salida.asset] as string).toUpperCase() : ''
  const wallet = typeof campos.from_wallet === 'string' ? campos.from_wallet : ''
  const saldoQ = useQuery({
    queryKey: ['nueva-operacion-saldo', activo, wallet],
    queryFn: () => portfolioApi.getRunningBalance({ asset: activo, wallet_id: wallet, ids: [], group_fees: true }),
    enabled: !!activo && !!wallet && /^[A-Za-z0-9._-]{1,32}$/.test(activo),
    staleTime: 15_000,
    retry: false,
  })

  const devuelto = original && salida?.asset === 'asset' && original.wallet_id === wallet
    && original.asset.toUpperCase() === activo && tipo?.id !== 'BUY_CRYPTO' ? Number(original.amount) || 0 : 0

  const obsoleta = clave !== (payload ? JSON.stringify(payload) : null)
  return {
    preview: payload && !simulacion.isError ? simulacion.data ?? null : null,
    calculando: !!payload && (obsoleta || simulacion.isFetching),
    // Al editar, la operación original ya está en el saldo: se devuelve para no avisar de falta de saldo de más.
    saldo: saldoQ.data ? saldoQ.data.current + devuelto : null,
    activoSaldo: activo,
  }
}
