// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { tituloDeRuta, useTituloPagina } from './useTituloPagina'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('tituloDeRuta', () => {
  it('da un título distinto por ruta', () => {
    const rutas = ['/', '/portfolio', '/fiscal', '/import', '/history', '/settings']
    const titulos = rutas.map(tituloDeRuta)
    expect(new Set(titulos).size).toBe(rutas.length)
    expect(titulos).toEqual([
      'Dashboard · CryptoFolio', 'Portfolio · CryptoFolio', 'Fiscal · CryptoFolio',
      'Importar · CryptoFolio', 'Historial · CryptoFolio', 'Ajustes · CryptoFolio',
    ])
  })
  it('tolera la barra final y marca las rutas desconocidas', () => {
    expect(tituloDeRuta('/fiscal/')).toBe('Fiscal · CryptoFolio')
    expect(tituloDeRuta('/nada')).toBe('Página no encontrada · CryptoFolio')
  })
})

let ir: (a: string) => void
function Pantalla() {
  useTituloPagina()
  const navegar = useNavigate()
  useEffect(() => { ir = navegar }, [navegar])
  return <main id="contenido" tabIndex={-1}><h1 tabIndex={-1}>Pantalla</h1></main>
}

function montar(ruta: string) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  act(() => { createRoot(el).render(<MemoryRouter initialEntries={[ruta]}><Pantalla /></MemoryRouter>) })
}

afterEach(() => { document.body.innerHTML = '' })

describe('useTituloPagina', () => {
  it('pone el título al cargar sin mover el foco y al navegar lleva el foco al h1', () => {
    montar('/portfolio')
    expect(document.title).toBe('Portfolio · CryptoFolio')
    expect(document.activeElement).toBe(document.body)
    act(() => ir('/history'))
    expect(document.title).toBe('Historial · CryptoFolio')
    expect(document.activeElement).toBe(document.querySelector('h1'))
  })
  it('un cambio solo de query no mueve el foco', () => {
    montar('/settings')
    act(() => ir('/settings?tab=fiscal'))
    expect(document.activeElement).toBe(document.body)
  })
})
