// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { useLivePrices } from '../hooks/useLivePrices'
import { usePricesStore } from '../store/pricesStore'
import { usePrivacyStore } from '../store/privacyStore'
import { igualesEstructural, memoPrivacidad } from './memoPrivacidad'
import { formatMoney } from './format'

vi.mock('./liveSocket', () => ({
  createLiveSocket: () => ({ close: () => undefined }),
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function render(el: React.ReactElement) {
  const host = document.createElement('div')
  act(() => createRoot(host).render(el))
  return { getByTestId: (id: string) => host.querySelector(`[data-testid="${id}"]`)! }
}

const renders = { raiz: 0, tarjeta: 0 }
const contar = (k: keyof typeof renders) => { renders[k]++ }

function Tarjeta() {
  contar('tarjeta')
  return <p data-testid="importe">{formatMoney(1234.5, 'EUR')}</p>
}
const TarjetaMemo = memoPrivacidad(Tarjeta)

// Hace de App: engancha los precios en vivo y pinta una tarjeta memoizada.
function Raiz() {
  contar('raiz')
  useLivePrices()
  return <TarjetaMemo />
}

describe('precios en vivo y memoización (#740)', () => {
  beforeEach(() => {
    renders.raiz = 0
    renders.tarjeta = 0
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.resolve({}) })))
    usePricesStore.setState({ prices: {}, open24: {}, connected: false, feedAgeMs: null, statusAt: null })
    usePrivacyStore.getState().setHidden(false)
  })

  it('un tick de precios o un mensaje de estado no repinta la raíz ni la tarjeta', async () => {
    const { getByTestId } = render(<Raiz />)
    await act(async () => { await Promise.resolve() })
    const antes = { ...renders }
    act(() => {
      usePricesStore.getState().mergePrices({ BTC: 50_000 })
      usePricesStore.getState().mergeOpen24({ BTC: 49_000 })
      usePricesStore.getState().setConnected(true)
      usePricesStore.getState().setFeedStatus({ feedAgeMs: 10, statusAt: 1 })
    })
    expect(renders).toEqual(antes)
    expect(getByTestId('importe').textContent).toContain('1.234,50')
  })

  it('la privacidad oculta el importe en la tarjeta memoizada sin repintar la raíz', () => {
    const { getByTestId } = render(<Raiz />)
    const raiz = renders.raiz
    act(() => usePrivacyStore.getState().toggle())
    expect(getByTestId('importe').textContent).toContain('••••')
    expect(renders.raiz).toBe(raiz)
    act(() => usePrivacyStore.getState().toggle())
    expect(getByTestId('importe').textContent).toContain('1.234,50')
  })
})

describe('igualesEstructural', () => {
  it('compara datos planos por contenido y funciones por identidad', () => {
    const f = () => 1
    expect(igualesEstructural({ a: [1, { b: 2 }], f }, { a: [1, { b: 2 }], f })).toBe(true)
    expect(igualesEstructural({ a: [1, 2] }, { a: [1, 3] })).toBe(false)
    expect(igualesEstructural({ f }, { f: () => 1 })).toBe(false)
    expect(igualesEstructural([1], { 0: 1 })).toBe(false)
    expect(igualesEstructural(undefined, null)).toBe(false)
  })
})
