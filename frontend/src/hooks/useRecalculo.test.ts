import { describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { portfolioApi } from '../api/portfolio'
import { consultarRecalculo, recalculoProgramado } from './useRecalculo'

// Tras guardar, el recálculo va en segundo plano (#713): el aviso pasa a «en
// curso» al momento y, al terminar, las cifras se vuelven a pedir.
describe('recalculoProgramado (#713)', () => {
  it('marca el estado como en curso sin esperar al sondeo y lo vuelve a pedir', () => {
    const client = new QueryClient()
    client.setQueryData(['fifo-estado'], { estado: 'ok' })
    const invalidar = vi.spyOn(client, 'invalidateQueries')
    recalculoProgramado(client)
    expect(client.getQueryData(['fifo-estado'])).toEqual({ estado: 'en-curso', fase: 'precios', done: 0, total: 0 })
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ['fifo-estado'] })
  })

  it('aunque el recálculo acabe antes del primer sondeo, al verlo terminado se recargan las cifras', async () => {
    const client = new QueryClient()
    client.setQueryData(['fifo-estado'], { estado: 'ok' })
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue()
    const reset = vi.spyOn(client, 'resetQueries').mockResolvedValue()
    vi.spyOn(portfolioApi, 'getRecalculo').mockResolvedValue({ estado: 'ok' })
    recalculoProgramado(client)
    expect(await consultarRecalculo(client)).toEqual({ estado: 'ok' })
    expect(reset).toHaveBeenCalledTimes(1)
    const predicado = reset.mock.calls[0][0]?.predicate as unknown as (q: { queryKey: unknown[] }) => boolean
    expect(predicado({ queryKey: ['portfolio'] })).toBe(true)
    expect(predicado({ queryKey: ['fifo-estado'] })).toBe(false)
  })
})
