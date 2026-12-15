import { beforeEach, describe, expect, it, vi } from 'vitest'

// Tras recalcular el FIFO se invalidan el resumen de Fiscal por ejercicio y su
// aviso de operaciones sin precio (#706). Los hooks se llaman fuera de React:
// useState y el cliente de consultas, simulados.
const invalidateQueries = vi.fn(async () => {})
vi.mock('react', async orig => ({ ...await orig<typeof import('react')>(), useState: <T,>(v: T) => [v, () => {}] }))
vi.mock('@tanstack/react-query', async orig => ({
  ...await orig<typeof import('@tanstack/react-query')>(),
  useQueryClient: () => ({ invalidateQueries }),
}))
vi.mock('../api/portfolio', () => ({
  portfolioApi: { runFifo: vi.fn(async () => ({ success: true, lotsCreated: 0, lotsConsumed: 0, totalGainEur: 0, totalLossEur: 0, comisionesMayores: [] })) },
}))

const { useRunFifo } = await import('./useRunFifo')
const { useRunFifoStream } = await import('./useRunFifoStream')
const invalidadas = () => invalidateQueries.mock.calls.map(c => (c as unknown as [{ queryKey: string[] }])[0].queryKey[0])

describe('invalidación tras recalcular el FIFO (#706)', () => {
  beforeEach(() => invalidateQueries.mockClear())

  it('useRunFifo invalida fiscal-summary-detail y fiscal-sin-precio', async () => {
    await useRunFifo().run()
    await vi.waitFor(() => expect(invalidadas()).toEqual(expect.arrayContaining(['fiscal-summary-detail', 'fiscal-sin-precio'])))
  })

  it('useRunFifoStream también, aunque el recálculo falle', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('sin red') }))
    try {
      await useRunFifoStream().run()
    } finally {
      vi.unstubAllGlobals()
    }
    expect(invalidadas()).toEqual(expect.arrayContaining(['fiscal-summary-detail', 'fiscal-sin-precio']))
  })
})
