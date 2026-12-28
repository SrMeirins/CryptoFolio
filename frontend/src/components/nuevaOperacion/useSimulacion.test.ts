import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { portfolioApi, type ManualTxPreview } from '../../api/portfolio'
import { claveSimulacion, MOTIVO_SIMULACION_TARDA, pedirSimulacion, previewDeConsulta, resultadoDeErrorDeConfirmacion, SIMULACION_LIMITE_MS, SIMULACION_TARDIA, simularParaConfirmar, SimulacionTardia } from './useSimulacion'

const OK: ManualTxPreview = { warnings: [], priceEur: 1, estimatedGainLoss: 2, efecto: null }

/** Petición que solo termina cuando se llama a `resolver`, y que atiende la señal como fetch. */
function peticionManual() {
  let resolver: (r: ManualTxPreview) => void = () => {}
  let senal: AbortSignal | undefined
  const espia = vi.spyOn(portfolioApi, 'previewManualTx').mockImplementation((_d, signal) => {
    senal = signal
    return new Promise<ManualTxPreview>((resolve, reject) => {
      resolver = resolve
      signal?.addEventListener('abort', () => reject(new DOMException('abortada', 'AbortError')))
    })
  })
  return { espia, resolver: (r: ManualTxPreview) => resolver(r), senal: () => senal }
}

describe('pedirSimulacion: límite de espera (#866)', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

  it('el límite es de 25 s: por debajo del timeout de 30 s del cliente', () => {
    expect(SIMULACION_LIMITE_MS).toBe(25_000)
  })

  it('si el servidor no contesta en el límite, lanza SimulacionTardia y aborta la petición', async () => {
    const p = peticionManual()
    const r = pedirSimulacion('{}', 1000)
    const captura = r.catch(e => e)
    await vi.advanceTimersByTimeAsync(1000)
    const e = await captura
    expect(e).toBeInstanceOf(SimulacionTardia)
    expect(e.message).toBe(MOTIVO_SIMULACION_TARDA)
    expect(p.senal()?.aborted).toBe(true)
  })

  it('una respuesta lenta pero dentro del límite se devuelve', async () => {
    const p = peticionManual()
    const r = pedirSimulacion('{}', 1000)
    await vi.advanceTimersByTimeAsync(999)
    p.resolver(OK)
    await expect(r).resolves.toBe(OK)
  })

  it('una respuesta justo después del límite ya no cuenta', async () => {
    const p = peticionManual()
    const captura = pedirSimulacion('{}', 1000).catch(e => e)
    await vi.advanceTimersByTimeAsync(1001)
    p.resolver(OK)
    expect(await captura).toBeInstanceOf(SimulacionTardia)
  })

  it('al contestar limpia el temporizador', async () => {
    peticionManual()
    vi.spyOn(portfolioApi, 'previewManualTx').mockResolvedValue(OK)
    await pedirSimulacion('{}', 1000)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('al cambiar la clave (señal abortada) cancela la petición y no deja temporizadores', async () => {
    const p = peticionManual()
    const externa = new AbortController()
    const captura = pedirSimulacion('{}', 1000, externa.signal).catch(e => e)
    externa.abort()
    const e = await captura
    expect(e).not.toBeInstanceOf(SimulacionTardia)
    expect((e as Error).name).toBe('AbortError')
    expect(p.senal()?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('una simulación sustituida sigue lanzando el error que se reintenta', async () => {
    vi.spyOn(portfolioApi, 'previewManualTx').mockResolvedValue({ ...OK, motivoSinEfecto: 'sustituida' })
    await expect(pedirSimulacion('{}', 1000)).rejects.not.toBeInstanceOf(SimulacionTardia)
  })
})

describe('SimulacionTardia y la vista previa (#866)', () => {
  it('el resumen mapea la tardanza a SIMULACION_TARDIA y no a «sin vista previa»', () => {
    expect(previewDeConsulta(true, new SimulacionTardia(), undefined)).toBe(SIMULACION_TARDIA)
    expect(previewDeConsulta(true, new Error('otro'), OK)).toBeNull()
    expect(previewDeConsulta(true, null, OK)).toBe(OK)
    expect(previewDeConsulta(false, new SimulacionTardia(), OK)).toBeNull()
  })

  it('la confirmación sigue sin efecto ante la tardanza y muestra cualquier otro error', () => {
    expect(resultadoDeErrorDeConfirmacion(new SimulacionTardia())).toEqual({ preview: SIMULACION_TARDIA })
    expect(resultadoDeErrorDeConfirmacion(new Error('falló'))).toEqual({ error: 'falló' })
  })
})

describe('simularParaConfirmar con la simulación en vuelo (#866)', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('si el observador del resumen se desmonta y cancela la petición compartida, la pide otra vez', async () => {
    const qc = new QueryClient()
    const json = '{"a":1}'
    let llamadas = 0
    vi.spyOn(portfolioApi, 'previewManualTx').mockImplementation((_d, signal) => {
      llamadas++
      return new Promise<ManualTxPreview>((resolve, reject) => {
        if (llamadas === 1) signal?.addEventListener('abort', () => reject(new DOMException('abortada', 'AbortError')))
        else resolve(OK)
      })
    })
    // El resumen en vivo: observador con la señal consumida, como useSimulacion.
    const observador = new QueryObserver(qc, { queryKey: claveSimulacion(json), queryFn: ({ signal }) => pedirSimulacion(json, 25_000, signal), retry: false })
    const baja = observador.subscribe(() => {})
    await vi.waitFor(() => expect(llamadas).toBe(1))
    // «Revisar y guardar»: la confirmación se engancha a la petición en vuelo y el formulario se desmonta.
    const confirmacion = simularParaConfirmar(qc, json)
    baja()
    await expect(confirmacion).resolves.toBe(OK)
    expect(llamadas).toBe(2)
  })
})
