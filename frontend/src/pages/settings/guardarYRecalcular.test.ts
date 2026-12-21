import { afterEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { portfolioApi } from '../../api/portfolio'
import { guardarYRecalcular, tituloFallo } from './guardarYRecalcular'

// Opciones que recalculan el FIFO (#709): si falla el recálculo, la opción ya está guardada.
type Run = Awaited<ReturnType<typeof portfolioApi.runFifo>>
const preparar = () => {
  const qc = new QueryClient()
  return { qc, invalidar: vi.spyOn(qc, 'invalidateQueries').mockResolvedValue(), set: vi.spyOn(portfolioApi, 'setConfig'), run: vi.spyOn(portfolioApi, 'runFifo') }
}
afterEach(() => vi.restoreAllMocks())

describe('guardarYRecalcular (#709)', () => {
  it('guarda, recalcula y refresca', async () => {
    const { qc, invalidar, set, run } = preparar()
    set.mockResolvedValue({ success: true })
    run.mockResolvedValue({} as Run)
    expect(await guardarYRecalcular(qc, 'k', 'v')).toEqual({ ok: true })
    expect(set).toHaveBeenCalledWith('k', 'v')
    expect(invalidar).toHaveBeenCalledOnce()
  })

  it('si falla el recálculo refresca igualmente y dice que la opción se guardó', async () => {
    const { qc, invalidar, set, run } = preparar()
    const error = new Error('fallo')
    set.mockResolvedValue({ success: true })
    run.mockRejectedValue(error)
    const r = await guardarYRecalcular(qc, 'k', 'v')
    expect(r).toEqual({ ok: false, guardado: true, error })
    expect(invalidar).toHaveBeenCalledOnce()
    expect(tituloFallo({ guardado: true }, 'No')).toBe('Opción guardada, falta recalcular el FIFO')
  })

  it('si no se guarda, no recalcula ni dice que se guardó', async () => {
    const { qc, invalidar, set, run } = preparar()
    set.mockRejectedValue(new Error('fallo'))
    expect(await guardarYRecalcular(qc, 'k', 'v')).toMatchObject({ ok: false, guardado: false })
    expect(run).not.toHaveBeenCalled()
    expect(invalidar).not.toHaveBeenCalled()
    expect(tituloFallo({ guardado: false }, 'No se pudo cambiar la opción')).toBe('No se pudo cambiar la opción')
  })
})
