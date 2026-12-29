import { describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import type { DailyPnlDay, DailyPnlResponse } from '../api/portfolio'

// Refresco incremental de la serie diaria (#739). Datos sintéticos.
const { getDailyPnl } = vi.hoisted(() => ({ getDailyPnl: vi.fn() }))
vi.mock('../api/portfolio', () => ({ portfolioApi: { getDailyPnl, getDaysDetail: vi.fn() } }))
vi.mock('../utils/pnlChart', () => ({ localToday: () => '2026-06-10' }))

const { dailyPnlQuery, mezclarSerie, desdeRefresco, daysDetailQuery } = await import('./currencyQueries')

const dia = (date: string, extra: Partial<DailyPnlDay> = {}): DailyPnlDay => ({
  date, value: 100, inflow: 0, outflow: 0, netCapitalFlow: 0, capitalIn: 0, capitalOut: 0, pnl: 1, pct: 1,
  cumulativePct: 1, cumulativeDietzPct: 1, cumulativePeakCapitalPct: 1, complete: true, live: false, ...extra,
})
const serie = (dias: DailyPnlDay[], extra: Partial<DailyPnlResponse> = {}): DailyPnlResponse => ({
  currency: 'EUR', from: dias[0]?.date ?? '', to: dias[dias.length - 1]?.date ?? '', timezone: 'Europe/Madrid', refreshing: false,
  totalPnl: 0, twrPct: 0, dietzPct: 0, peakCapitalPct: 0, days: dias, today: null, serie: 'v1', ...extra,
})

describe('desdeRefresco', () => {
  it('pide desde ayer, o desde el primer día con cierres incompletos si es anterior', () => {
    expect(desdeRefresco(serie([dia('2026-06-08'), dia('2026-06-09')]), '2026-06-10')).toBe('2026-06-09')
    expect(desdeRefresco(serie([dia('2026-06-01', { complete: false }), dia('2026-06-09')]), '2026-06-10')).toBe('2026-06-01')
    expect(desdeRefresco(serie([dia('2026-06-10', { complete: false, live: true })]), '2026-06-10')).toBe('2026-06-09')
  })
})

describe('mezclarSerie', () => {
  const previa = serie([dia('2026-06-07'), dia('2026-06-08'), dia('2026-06-09'), dia('2026-06-10', { live: true, pnl: 5 })])

  it('conserva los días anteriores a since y toma del servidor el resto y todos los totales', () => {
    const nueva = serie([dia('2026-06-09', { pnl: 2 }), dia('2026-06-10', { live: true, pnl: 7 })], { parcial: true, totalPnl: 42 })
    const m = mezclarSerie(previa, nueva, '2026-06-09')
    expect(m.days.map(d => [d.date, d.pnl])).toEqual([['2026-06-07', 1], ['2026-06-08', 1], ['2026-06-09', 2], ['2026-06-10', 7]])
    expect(m.totalPnl).toBe(42)
    expect(m.parcial).toBeUndefined()
  })

  it('sin la misma serie, sin respuesta parcial o sin datos previos devuelve la respuesta tal cual', () => {
    const completa = serie([dia('2026-06-10')], { serie: 'v2' })
    expect(mezclarSerie(previa, { ...completa, parcial: true }, '2026-06-09')).toEqual({ ...completa, parcial: true })
    expect(mezclarSerie(previa, serie([dia('2026-06-10')]), '2026-06-09').days).toHaveLength(1)
    expect(mezclarSerie(undefined, { ...completa, parcial: true, serie: 'v1' }, '2026-06-09').days).toHaveLength(1)
  })
})

describe('dailyPnlQuery', () => {
  it('la primera carga pide la serie entera y las siguientes solo los días nuevos, mezclados en la caché', async () => {
    getDailyPnl.mockReset()
    const qc = new QueryClient()
    getDailyPnl.mockResolvedValueOnce(serie([dia('2026-06-08'), dia('2026-06-09'), dia('2026-06-10', { live: true })]))
    await qc.fetchQuery({ ...dailyPnlQuery('EUR'), staleTime: 0 })
    expect(getDailyPnl).toHaveBeenLastCalledWith(undefined, undefined, 'EUR')

    getDailyPnl.mockResolvedValueOnce(serie([dia('2026-06-09'), dia('2026-06-10', { live: true, pnl: 9 })], { parcial: true }))
    const r = await qc.fetchQuery({ ...dailyPnlQuery('EUR'), staleTime: 0 })
    expect(getDailyPnl).toHaveBeenLastCalledWith(undefined, undefined, 'EUR', { since: '2026-06-09', serie: 'v1' })
    expect(r.days.map(d => d.date)).toEqual(['2026-06-08', '2026-06-09', '2026-06-10'])
    expect(r.days[2].pnl).toBe(9)
  })

  it('si el servidor devuelve la serie entera (datos cambiados) sustituye la anterior', async () => {
    getDailyPnl.mockReset()
    const qc = new QueryClient()
    getDailyPnl.mockResolvedValueOnce(serie([dia('2026-06-08'), dia('2026-06-09')]))
    await qc.fetchQuery({ ...dailyPnlQuery('EUR'), staleTime: 0 })
    getDailyPnl.mockResolvedValueOnce(serie([dia('2026-06-09')], { serie: 'v2' }))
    expect((await qc.fetchQuery({ ...dailyPnlQuery('EUR'), staleTime: 0 })).days).toHaveLength(1)
  })

  it('con un rango explícito (mes) siempre pide ese rango, sin incremental', async () => {
    getDailyPnl.mockReset()
    const qc = new QueryClient()
    getDailyPnl.mockResolvedValue(serie([dia('2026-06-09')]))
    await qc.fetchQuery({ ...dailyPnlQuery('EUR', '2026-06-01', '2026-06-10'), staleTime: 0 })
    await qc.fetchQuery({ ...dailyPnlQuery('EUR', '2026-06-01', '2026-06-10'), staleTime: 0 })
    expect(getDailyPnl).toHaveBeenNthCalledWith(2, '2026-06-01', '2026-06-10', 'EUR')
  })
})

describe('daysDetailQuery', () => {
  it('cuelga de la clave pnl-day, que invalidan las escrituras', () => {
    expect(daysDetailQuery('EUR', ['2026-06-09', '2026-06-10']).queryKey.slice(0, 2)).toEqual(['pnl-day', 'EUR'])
  })
})
