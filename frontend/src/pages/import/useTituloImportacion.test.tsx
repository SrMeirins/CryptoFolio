// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { useTituloPagina } from '../../hooks/useTituloPagina'
import { useTituloImportacion } from './useTituloImportacion'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Layout() {
  useTituloPagina()
  const navegar = useNavigate()
  useEffect(() => { (globalThis as { __ir?: unknown }).__ir = navegar }, [navegar])
  return (
    <Routes>
      <Route path="/import" element={<Importando />} />
      <Route path="/history" element={<main id="contenido"><h1 tabIndex={-1}>h</h1></main>} />
    </Routes>
  )
}
function Importando() {
  useTituloImportacion([{ type: 'progress', done: 1, total: 4 } as never], true)
  return <main id="contenido"><h1 tabIndex={-1}>i</h1></main>
}

afterEach(() => { document.body.innerHTML = '' })

describe('useTituloImportacion y useTituloPagina (#748)', () => {
  it('al salir de Importar con una importación en curso, la pantalla nueva conserva su título', () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    act(() => { createRoot(el).render(<MemoryRouter initialEntries={['/import']}><Layout /></MemoryRouter>) })
    const ir = (globalThis as { __ir?: (a: string) => void }).__ir!
    expect(document.title).not.toBe('Historial · CryptoFolio')
    act(() => ir('/history'))
    expect(document.title).toBe('Historial · CryptoFolio')
  })
})
