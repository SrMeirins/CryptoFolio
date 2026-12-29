// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AssetPriceChart } from './AssetPriceChart'
import { ToastContext } from '../../components/toastContext'
import { setAmountsHidden } from '../../utils/format'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// Diez cierres diarios sintéticos de un activo inventado.
const cierres = Array.from({ length: 10 }, (_, i) => ({ date: `2026-03-${String(i + 1).padStart(2, '0')}`, price: 100 + i * 7.25 }))
vi.mock('../../api/prices', () => ({ pricesApi: { getCloses: vi.fn(async () => ({ closes: { AAA: cierres } })) } }))

// jsdom no trae ResizeObserver (recharts lo usa en ResponsiveContainer).
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

const noop = () => {}
const toast = { addToast: noop, success: noop, error: noop, warning: noop, info: noop, fail: noop } as unknown as React.ContextType<typeof ToastContext>

afterEach(() => { setAmountsHidden(false); document.body.innerHTML = '' })

async function montar() {
  const cont = document.body.appendChild(document.createElement('div'))
  await act(async () => {
    createRoot(cont).render(createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(ToastContext.Provider, { value: toast }, createElement(MemoryRouter, null, createElement(AssetPriceChart, {
        asset: 'AAA', currency: 'EUR', rate: 1, livePriceEur: undefined, avgPrice: null, buys: [], sales: [], firstOpenedAt: '2026-03-01T00:00:00Z',
      })))))
  })
  await act(async () => { await new Promise(r => setTimeout(r, 20)) })
  return cont.querySelector<HTMLElement>('[data-testid="grafico-precio"]')!
}
const tecla = (el: Element, key: string, altKey = true) =>
  act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, altKey, bubbles: true, cancelable: true })) })
const anuncio = (g: Element) => g.querySelector('[data-testid="punto-activo"]')!.textContent

describe('AssetPriceChart con teclado (#749)', () => {
  it('es un grupo enfocable y anuncia el precio del día activo', async () => {
    const g = await montar()
    expect(g.getAttribute('role')).toBe('group')
    expect(g.tabIndex).toBe(0)
    expect(anuncio(g)).toBe('')
    tecla(g, 'End')
    expect(anuncio(g)).toMatch(/165,25/)
    tecla(g, 'ArrowLeft')
    expect(anuncio(g)).toMatch(/158,00/)
    tecla(g, 'Home')
    expect(anuncio(g)).toMatch(/100,00/)
  })

  it('la tabla alternativa coincide valor a valor con la serie', async () => {
    const g = await montar()
    const filas = [...g.querySelectorAll('tbody tr')].map(tr => tr.lastElementChild!.textContent!)
    expect(filas).toHaveLength(cierres.length)
    cierres.forEach((c, i) => {
      const numero = c.price.toFixed(2).replace('.', ',')
      expect(filas[i]).toContain(numero)
    })
  })

  it('los precios de mercado no se ocultan con los importes ocultos: el anuncio dice lo mismo que el tooltip y la tabla', async () => {
    // formatPrice es el mismo formato del tooltip y de los ejes: son cotizaciones públicas, no saldos del usuario.
    setAmountsHidden(true)
    const g = await montar()
    tecla(g, 'End')
    const ultimaFila = g.querySelector('tbody tr:last-child td')!.textContent
    expect(anuncio(g)).toContain(ultimaFila)
  })
})
