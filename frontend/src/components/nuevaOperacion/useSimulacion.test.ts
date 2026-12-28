import { afterEach, describe, expect, it, vi } from 'vitest'
import { portfolioApi } from '../../api/portfolio'
import { pedirSimulacion, SIMULACION_TARDIA } from './useSimulacion'

describe('pedirSimulacion: límite de espera (#866)', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

  it('si el servidor no contesta en el límite, devuelve «sin efecto» en vez de seguir calculando', async () => {
    vi.useFakeTimers()
    vi.spyOn(portfolioApi, 'previewManualTx').mockReturnValue(new Promise(() => {}))
    const p = pedirSimulacion('{}', 1000)
    await vi.advanceTimersByTimeAsync(1000)
    const r = await p
    expect(r).toBe(SIMULACION_TARDIA)
    expect(r.efecto).toBeNull()
    expect(r.motivoSinEfecto).toContain('Se calculará al guardar')
  })

  it('si contesta a tiempo, devuelve la respuesta', async () => {
    const resp = { warnings: [], priceEur: 1, estimatedGainLoss: 2, efecto: null }
    vi.spyOn(portfolioApi, 'previewManualTx').mockResolvedValue(resp)
    expect(await pedirSimulacion('{}', 1000)).toBe(resp)
  })

  it('una simulación sustituida sigue lanzando el error que se reintenta', async () => {
    vi.spyOn(portfolioApi, 'previewManualTx').mockResolvedValue({ warnings: [], priceEur: null, estimatedGainLoss: null, motivoSinEfecto: 'sustituida' })
    await expect(pedirSimulacion('{}', 1000)).rejects.toThrow()
  })
})
