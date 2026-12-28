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

/**
 * Límite de espera de la simulación (#866). Sale del peor caso del servidor: el precio del día
 * puede pasar por varias fuentes, con reintentos y `Retry-After` de Binance y un fetch de hasta 10 s
 * cada una. Queda por debajo de los 30 s del cliente HTTP, para que el resumen explique la tardanza
 * en vez de acabar en un «Tiempo de espera agotado».
 */
export const SIMULACION_LIMITE_MS = 25_000

/** Lo que dice el resumen cuando la simulación vence el límite: es la simulación la que tarda, no falta el precio. */
export const MOTIVO_SIMULACION_TARDA = 'La simulación tarda más de lo normal. Se calculará al guardar.'

/** Resultado «sin efecto» que se enseña cuando la simulación venció el límite. No se guarda en la caché. */
export const SIMULACION_TARDIA: ManualTxPreview = {
  warnings: [], priceEur: null, estimatedGainLoss: null, efecto: null,
  motivoSinEfecto: MOTIVO_SIMULACION_TARDA,
}

/** La simulación no contestó en el límite. Al ser un error, React Query no la guarda: se vuelve a pedir al reabrir o al confirmar. */
export class SimulacionTardia extends Error {
  constructor() { super(MOTIVO_SIMULACION_TARDA) }
}

/**
 * Pide la vista previa; si el servidor la descartó por otra más reciente, lo dice con un error que se reintenta.
 * Si tarda más del límite, aborta la petición y lanza `SimulacionTardia` en lugar de dejar el cálculo abierto (#866).
 * `signal` es la de React Query: se aborta al cambiar los datos.
 */
export async function pedirSimulacion(payloadJson: string, limiteMs = SIMULACION_LIMITE_MS, signal?: AbortSignal): Promise<ManualTxPreview> {
  const ctl = new AbortController()
  let vencido = false
  const alAbortar = () => ctl.abort()
  signal?.addEventListener('abort', alAbortar)
  const temporizador = setTimeout(() => { vencido = true; ctl.abort() }, limiteMs)
  // Si la petición no atiende la señal, el límite tampoco queda esperándola.
  const corte = new Promise<never>((_, reject) => {
    ctl.signal.addEventListener('abort', () => reject(vencido ? new SimulacionTardia() : new DOMException('Simulación cancelada', 'AbortError')))
  })
  corte.catch(() => {})
  try {
    const r = await Promise.race([portfolioApi.previewManualTx(JSON.parse(payloadJson) as Record<string, unknown>, ctl.signal), corte])
    if (r.motivoSinEfecto === 'sustituida') throw new SimulacionSustituida()
    return r
  } catch (e) {
    if (vencido) throw new SimulacionTardia()
    throw e
  } finally {
    clearTimeout(temporizador)
    signal?.removeEventListener('abort', alAbortar)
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
    queryFn: ({ signal }) => pedirSimulacion(clave as string, SIMULACION_LIMITE_MS, signal),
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
    preview: !payload ? null : simulacion.error instanceof SimulacionTardia ? SIMULACION_TARDIA : simulacion.isError ? null : simulacion.data ?? null,
    calculando: !!payload && (obsoleta || simulacion.isFetching),
  }
}
