import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { portfolioApi, type ManualTxPreview, type OperationType, type Transaction } from '../../api/portfolio'
import { useDebounce } from '../../hooks/useDebounce'
import { buildTxData } from '../manualTxData'

/** Cuerpo de la vista previa: los datos como al guardar y, al editar, el id de la operación. */
export function payloadSimulacion(tipoId: string, campos: Record<string, unknown>, original?: Transaction): Record<string, unknown> {
  return { ...buildTxData({ operationTypeId: tipoId, fields: campos }, original), editId: original?.id }
}

/** Clave de React Query de una simulación: la confirmación la reutiliza si los datos no cambiaron (#551). */
export function claveSimulacion(payloadJson: string | null) {
  return ['nueva-operacion-simulacion', payloadJson] as const
}

/** Otra simulación más reciente ocupó el turno en el servidor: se vuelve a pedir. */
class SimulacionSustituida extends Error {
  constructor() { super('otra simulación más reciente ocupó el turno') }
}

/** Reintento de una simulación sustituida (hasta 3 veces): la usan el resumen y la confirmación. */
export const reintentarSustituida = (intentos: number, error: unknown): boolean => error instanceof SimulacionSustituida && intentos < 3

/** Límite de espera de la simulación: pasado, el resumen deja de decir «Calculando…» (#866). */
export const SIMULACION_LIMITE_MS = 15_000

/** Resultado cuando el servidor no contesta a tiempo (p. ej. la cola de precios del proveedor está ocupada). */
export const SIMULACION_TARDIA: ManualTxPreview = {
  warnings: [], priceEur: null, estimatedGainLoss: null, efecto: null,
  motivoSinEfecto: 'Sin precio ahora mismo. Se calculará al guardar.',
}

/**
 * Pide la vista previa; si el servidor la descartó por otra más reciente, lo dice con un error que se reintenta.
 * Si tarda más del límite, devuelve «sin efecto» en lugar de dejar el cálculo abierto sin fin (#866).
 */
export async function pedirSimulacion(payloadJson: string, limiteMs = SIMULACION_LIMITE_MS): Promise<ManualTxPreview> {
  let temporizador: ReturnType<typeof setTimeout> | undefined
  const tarde = new Promise<null>(resolve => { temporizador = setTimeout(() => resolve(null), limiteMs) })
  try {
    const r = await Promise.race([portfolioApi.previewManualTx(JSON.parse(payloadJson) as Record<string, unknown>), tarde])
    if (r === null) return SIMULACION_TARDIA
    if (r.motivoSinEfecto === 'sustituida') throw new SimulacionSustituida()
    return r
  } finally {
    clearTimeout(temporizador)
  }
}

/** Tiempo durante el que la confirmación reutiliza la simulación del formulario sin repetirla. */
export const SIMULACION_VIGENTE_MS = 60_000

/**
 * Datos vivos del paso 2 (#551): la simulación del motor FIFO con lo escrito
 * (se pide con el formulario completo, tras una pausa al teclear).
 */
export function useSimulacion({ tipo, campos, completo, activa, original }: {
  tipo: OperationType | null
  /** Campos ya preparados como al guardar (los del tipo y el precio del día). */
  campos: Record<string, unknown>
  completo: boolean
  activa: boolean
  original?: Transaction
}) {
  const payload = tipo && completo && activa ? payloadSimulacion(tipo.id, campos, original) : null
  const json = payload ? JSON.stringify(payload) : null
  const clave = useDebounce(json, 600)

  const simulacion = useQuery<ManualTxPreview>({
    queryKey: claveSimulacion(clave),
    queryFn: () => pedirSimulacion(clave as string),
    enabled: clave !== null && payload !== null,
    staleTime: SIMULACION_VIGENTE_MS,
    gcTime: SIMULACION_VIGENTE_MS,
    retry: reintentarSustituida,
    retryDelay: 300,
    // Mientras se recalcula se sigue viendo el último valor, atenuado, en vez de parpadear.
    placeholderData: keepPreviousData,
  })

  const obsoleta = clave !== json
  return {
    preview: payload && !simulacion.isError ? simulacion.data ?? null : null,
    calculando: !!payload && (obsoleta || simulacion.isFetching),
  }
}
