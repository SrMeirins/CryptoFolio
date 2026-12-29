// @vitest-environment jsdom
import { act, Profiler, useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CryptoRowComponent } from './AssetTableCryptoRow'
import { usePricesStore } from '../store/pricesStore'
import { useLiveDayPnl } from '../hooks/useLiveDayPnl'
import { memoPrivacidad } from '../utils/memoPrivacidad'
import type { CryptoRow } from '../utils/assetTable'
import type { LiveDayBase } from '../api/portfolio'
import { COLUMNAS_DEFECTO, columnasVisibles } from '../utils/portfolioColumns'

// Renders reales (#740): una fila de la tabla y una tarjeta con P&L en vivo solo
// se repintan cuando cambia el precio que usan. Datos sintéticos.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const renders = { fila: 0, tarjeta: 0 }
const contar = (k: keyof typeof renders) => () => { renders[k] += 1 }
// Una llamada por cada ejecución de la función de la fila. Con el precio propio
// son dos: el destello (useFlashOnChange) ajusta estado durante el render y React
// la ejecuta de nuevo, dentro del mismo pintado.
vi.mock('../hooks/useDisplayCurrency', () => ({
  useCurrency: () => { renders.fila += 1; return 'EUR' },
}))

const row: CryptoRow = {
  kind: 'crypto', asset: 'BTC', value: 100, totalQuantity: 1, totalCostBasis: 80, avgPrice: 80,
  wallets: [{ wallet_id: 'w1', wallet_name: 'Cartera', wallet_color: '#6366f1', wallet_kind: 'hardware', quantity: 1, costBasis: 80 }],
}
const columns = columnasVisibles(COLUMNAS_DEFECTO, { compact: false, parcial: false })

// Hace de AssetTable: lee los precios enteros y recrea fila, métricas y mapas en cada render.
function Tabla() {
  const prices = usePricesStore(s => s.prices)
  return (
    <table><tbody>
      <CryptoRowComponent row={{ ...row, wallets: [...row.wallets] }} columns={columns} prices={prices} yesterdayPrices={{}} totalPortfolioValue={1000} />
    </tbody></table>
  )
}

const base: LiveDayBase = { date: '2026-01-01', previousValue: 100, holdings: { BTC: 1 }, flows: [], pricesEur: { BTC: 100 } }

function TarjetaVista() {
  const live = useLiveDayPnl(useMemo(() => base, []), 'EUR')
  return <p>{live?.pnl}</p>
}
const Tarjeta = memoPrivacidad(TarjetaVista)

function montar(el: React.ReactElement) {
  const host = document.createElement('div')
  act(() => createRoot(host).render(
    <QueryClientProvider client={new QueryClient()}><MemoryRouter>{el}</MemoryRouter></QueryClientProvider>,
  ))
}
const tick = (p: Record<string, number>) => act(() => usePricesStore.getState().mergePrices(p))

describe('renders reales con ticks de precios (#740)', () => {
  beforeEach(() => {
    renders.fila = 0
    renders.tarjeta = 0
    usePricesStore.setState({ prices: { BTC: 100, ETH: 50 }, open24: {} })
  })

  it('la fila no se repinta con el tick de otro activo y sí con el suyo', () => {
    montar(<Tabla />)
    const inicial = renders.fila
    tick({ ETH: 51 })
    expect(renders.fila - inicial).toBe(0)
    tick({ BTC: 101 })
    expect(renders.fila - inicial).toBe(2) // un pintado: render y reajuste del destello
  })

  it('un tick con los mismos valores no cambia el mapa de precios', () => {
    const antes = usePricesStore.getState().prices
    tick({ BTC: 100 })
    expect(usePricesStore.getState().prices).toBe(antes)
  })

  it('una tarjeta con P&L en vivo no se repinta con un tick que no le afecta', () => {
    montar(<Profiler id="tarjeta" onRender={contar('tarjeta')}><Tarjeta /></Profiler>)
    const inicial = renders.tarjeta
    tick({ ETH: 52 })
    expect(renders.tarjeta - inicial).toBe(0)
    tick({ BTC: 105 })
    expect(renders.tarjeta - inicial).toBe(1)
  })
})
