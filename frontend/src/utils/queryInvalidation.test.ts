import { describe, expect, it, vi } from 'vitest'
import type { QueryClient } from '@tanstack/react-query'
import { invalidateFifoResultQueries, invalidateTransactionQueries } from './queryInvalidation'

function fakeClient() {
  const invalidateQueries = vi.fn()
  return { client: { invalidateQueries } as unknown as QueryClient, invalidated: () => invalidateQueries.mock.calls.map(c => c[0].queryKey[0]) }
}

describe('invalidateTransactionQueries', () => {
  it('invalida también las consultas por moneda (#177), por prefijo para ambas monedas', () => {
    const { client, invalidated } = fakeClient()
    invalidateTransactionQueries(client)
    expect(invalidated()).toEqual(expect.arrayContaining(['transactions', 'eur-flow', 'daily-pnl', 'intraday-pnl']))
    expect(invalidated()).not.toContain('imports')
  })

  it('invalida el recuento de operaciones por wallet, que bloquea su borrado (#711)', () => {
    const { client, invalidated } = fakeClient()
    invalidateTransactionQueries(client)
    expect(invalidated()).toContain('wallet-summary')
  })

  it('invalida el resumen de Fiscal por ejercicio y su aviso de operaciones sin precio (#706)', () => {
    const { client, invalidated } = fakeClient()
    invalidateTransactionQueries(client)
    expect(invalidated()).toEqual(expect.arrayContaining(['fiscal-summary-detail', 'fiscal-sin-precio']))
  })

  it('invalida los precios pendientes de Importación: rendimientos sin precio y depósitos sin coste (#707)', () => {
    const { client, invalidated } = fakeClient()
    invalidateTransactionQueries(client)
    expect(invalidated()).toEqual(expect.arrayContaining(['rendimientos-sin-precio', 'pending-deposits']))
  })

  it('invalida el aviso de lotes insuficientes en Fiscal y la campana (#709)', async () => {
    const alta = fakeClient()
    invalidateTransactionQueries(alta.client)
    const recalculo = fakeClient()
    await invalidateFifoResultQueries(recalculo.client)
    for (const c of [alta, recalculo]) expect(c.invalidated()).toEqual(expect.arrayContaining(['fiscal-deficits', 'notifications']))
  })

  it('includeImports añade la lista de importaciones', () => {
    const { client, invalidated } = fakeClient()
    invalidateTransactionQueries(client, { includeImports: true })
    expect(invalidated()).toContain('imports')
  })
})

describe('invalidateFifoResultQueries (#706)', () => {
  it('tras recalcular invalida la clave real del resumen de Fiscal y el aviso de operaciones sin precio', async () => {
    const { client, invalidated } = fakeClient()
    await invalidateFifoResultQueries(client)
    expect(invalidated()).toEqual(expect.arrayContaining(['fiscal-summary-detail', 'fiscal-sin-precio', 'fiscal-summary', 'fifo-lots']))
  })
})
