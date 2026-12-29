// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { BarrasPnl } from './BarrasPnl'
import { setAmountsHidden } from '../../../utils/format'
import type { BarraPnl } from '../../../utils/pnlPeriodo'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
// jsdom no trae ResizeObserver (recharts lo usa en ResponsiveContainer).
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

afterEach(() => { setAmountsHidden(false); document.body.innerHTML = '' })

// Tres días sintéticos.
const barras: BarraPnl[] = [
  { key: '2026-03-02', desde: '2026-03-02', hasta: '2026-03-02', pnl: 10, acumulado: 10, enCurso: false },
  { key: '2026-03-03', desde: '2026-03-03', hasta: '2026-03-03', pnl: -4, acumulado: 6, enCurso: false },
  { key: '2026-03-04', desde: '2026-03-04', hasta: '2026-03-04', pnl: 25.5, acumulado: 31.5, enCurso: true },
]

function montar() {
  const cont = document.body.appendChild(document.createElement('div'))
  act(() => {
    createRoot(cont).render(createElement(BarrasPnl, { barras, agrupacion: 'dia', currency: 'EUR', oculto: false, animationKey: 'k' }))
  })
  return cont.querySelector<HTMLElement>('[data-testid="barras-pnl-periodo"]')!
}
const tecla = (el: Element, key: string, altKey = true) =>
  act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, altKey, bubbles: true, cancelable: true })) })
const anuncio = (g: Element) => g.querySelector('[data-testid="punto-activo"]')!.textContent
const celdas = (g: Element) => [...g.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(c => c.textContent))

describe('BarrasPnl con teclado (#749)', () => {
  it('es un grupo enfocable que anuncia la barra activa con Alt y las flechas', () => {
    const g = montar()
    expect(g.getAttribute('role')).toBe('group')
    expect(g.tabIndex).toBe(0)
    expect(anuncio(g)).toBe('')
    tecla(g, 'ArrowLeft')
    expect(anuncio(g)).toContain('en curso')
    expect(anuncio(g)).toMatch(/25,50/)
    expect(anuncio(g)).toMatch(/31,50/)
    tecla(g, 'ArrowLeft')
    expect(anuncio(g)).toMatch(/4,00/)
    tecla(g, 'Home')
    expect(anuncio(g)).toMatch(/10,00/)
  })

  it('sin Alt no anuncia nada', () => {
    const g = montar()
    tecla(g, 'ArrowLeft', false)
    expect(anuncio(g)).toBe('')
  })

  it('la tabla alternativa trae los valores de cada barra, en orden', () => {
    const t = celdas(montar())
    expect(t).toHaveLength(3)
    expect(t.map(f => f.length)).toEqual([3, 3, 3])
    expect(t[0][1]).toMatch(/10,00/); expect(t[0][2]).toMatch(/10,00/)
    expect(t[1][1]).toMatch(/4,00/); expect(t[1][2]).toMatch(/6,00/)
    expect(t[2][1]).toMatch(/25,50/); expect(t[2][2]).toMatch(/31,50/)
  })

  it('con los importes ocultos ni el anuncio ni la tabla revelan cifras', () => {
    setAmountsHidden(true)
    const g = montar()
    tecla(g, 'End')
    const texto = `${anuncio(g)} ${g.querySelector('[data-testid="tabla-grafico"]')!.textContent}`
    expect(texto).not.toMatch(/25,5|31,5|10,00|4,00/)
  })

  it('la pista visible aparece con el foco y el punto sigue al pasar a un hijo, no al salir', () => {
    const g = montar()
    expect(g.querySelector('[data-testid="pista-teclado"]')).toBeNull()
    act(() => g.focus())
    expect(g.querySelector('[data-testid="pista-teclado"]')).not.toBeNull()
    tecla(g, 'End')
    act(() => { g.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: g.firstElementChild })) })
    expect(anuncio(g)).not.toBe('')
    act(() => { g.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body })) })
    expect(anuncio(g)).toBe('')
    expect(g.querySelector('[data-testid="pista-teclado"]')).toBeNull()
  })
})
