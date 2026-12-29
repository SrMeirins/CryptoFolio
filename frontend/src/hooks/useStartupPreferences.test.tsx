// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const getConfig = vi.fn()
vi.mock('../api/portfolio', () => ({ portfolioApi: { getConfig: () => getConfig() } }))

let ruta = ''
async function montar(raiz: Root) {
  const { useStartupPreferences } = await import('./useStartupPreferences')
  const { useTituloPagina } = await import('./useTituloPagina')
  function Pantalla() {
    const esperar = useStartupPreferences()
    useTituloPagina(esperar)
    ruta = useLocation().pathname
    return <main id="contenido" tabIndex={-1}><h1 tabIndex={-1}>x</h1></main>
  }
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  await act(async () => {
    raiz.render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={['/']}><Pantalla /></MemoryRouter></QueryClientProvider>)
  })
}

describe('arranque con página de inicio configurada (#748)', () => {
  let raiz: Root
  beforeEach(() => {
    vi.resetModules()
    document.title = 'CryptoFolio'
    const el = document.createElement('div')
    document.body.appendChild(el)
    raiz = createRoot(el)
  })
  afterEach(() => { act(() => raiz.unmount()); document.body.innerHTML = '' })

  it('redirige sin pasar por «Dashboard» y sin mover el foco', async () => {
    const titulos: string[] = []
    const obs = new MutationObserver(() => titulos.push(document.title))
    obs.observe(document.querySelector('title') ?? document.head, { childList: true, subtree: true, characterData: true })
    getConfig.mockResolvedValue({ start_page: '/portfolio' })
    await montar(raiz)
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    obs.disconnect()
    expect(ruta).toBe('/portfolio')
    expect(document.title).toBe('Portfolio · CryptoFolio')
    expect(titulos).not.toContain('Dashboard · CryptoFolio')
    expect(document.activeElement).toBe(document.body)
  })

  it('sin página de inicio configurada pone el título del Dashboard al llegar la configuración', async () => {
    getConfig.mockResolvedValue({})
    await montar(raiz)
    await act(async () => { await new Promise(r => setTimeout(r, 0)) })
    expect(ruta).toBe('/')
    expect(document.title).toBe('Dashboard · CryptoFolio')
    expect(document.activeElement).toBe(document.body)
  })
})
