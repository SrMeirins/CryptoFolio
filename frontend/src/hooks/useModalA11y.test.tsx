// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { tabulables, useModalA11y } from './useModalA11y'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function caja(html: string): HTMLElement {
  const d = document.createElement('div')
  d.innerHTML = html
  document.body.appendChild(d)
  return d
}

afterEach(() => { document.body.innerHTML = '' })

describe('tabulables', () => {
  it('ignora deshabilitados, inertes, ocultos y tabindex negativo', () => {
    const d = caja(`
      <button id="a">a</button>
      <button id="b" disabled>b</button>
      <div inert><button id="c">c</button></div>
      <button id="d" hidden>d</button>
      <button id="e" style="display:none">e</button>
      <input id="f" type="hidden">
      <a id="g" href="#" tabindex="-1">g</a>
      <fieldset disabled><input id="h"></fieldset>
      <button id="i">i</button>`)
    expect(tabulables(d).map(e => e.id)).toEqual(['a', 'i'])
  })

  it('cuenta summary, contenteditable e iframe, y solo el summary de un details cerrado', () => {
    const d = caja(`
      <details id="cerrado"><summary id="s1">s</summary><button id="dentro">x</button></details>
      <details open><summary id="s2">s</summary><button id="fuera">x</button></details>
      <div id="ce" contenteditable="true">t</div>
      <div id="no" contenteditable="false">t</div>
      <iframe id="fr"></iframe>`)
    expect(tabulables(d).map(e => e.id)).toEqual(['s1', 's2', 'fuera', 'ce', 'fr'])
  })
})

describe('useModalA11y', () => {
  function montar() {
    document.body.innerHTML = '<div id="fondo"><button id="menu">menu</button></div><div id="portal"></div>'
    const onClose = vi.fn()
    function Dialogo() {
      const ref = useModalA11y<HTMLDivElement>(onClose)
      return createElement('div', { ref, role: 'dialog' },
        createElement('button', { id: 'uno' }, 'uno'),
        createElement('button', { id: 'dos' }, 'dos'),
        createElement('button', { id: 'off', disabled: true }, 'off'),
        createElement('details', null, createElement('summary', { id: 'sum' }, 's')))
    }
    const root = createRoot(document.getElementById('portal')!)
    act(() => { root.render(createElement(Dialogo)) })
    return { root, onClose }
  }
  const tab = (shift = false) => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true }))

  it('Tab recorre el diálogo y vuelve al primero pasando por summary, sin tocar el deshabilitado', () => {
    montar()
    expect(document.activeElement?.id).toBe('uno')
    const vistos: string[] = []
    for (let i = 0; i < 3; i++) { tab(); vistos.push(document.activeElement?.id ?? '') }
    // El Tab nativo (no simulado aquí) avanza entre medias; el hook solo cierra los extremos.
    expect(vistos).toEqual(['uno', 'uno', 'uno'])
    ;(document.getElementById('sum') as HTMLElement).focus()
    tab()
    expect(document.activeElement?.id).toBe('uno')
  })

  it('Shift+Tab desde el primero va al último tabulable (summary)', () => {
    montar()
    tab(true)
    expect(document.activeElement?.id).toBe('sum')
  })

  it('el fondo queda inerte mientras está abierto y se restaura al cerrar', () => {
    const { root } = montar()
    expect(document.getElementById('fondo')?.hasAttribute('inert')).toBe(true)
    act(() => { root.render(null) })
    expect(document.getElementById('fondo')?.hasAttribute('inert')).toBe(false)
  })

  it('focusin fuera del diálogo devuelve el foco dentro', () => {
    montar()
    const menu = document.getElementById('menu') as HTMLElement
    act(() => { menu.dispatchEvent(new FocusEvent('focusin', { bubbles: true })) })
    expect(document.activeElement?.id).toBe('uno')
  })

  it('un desplegable en portal (data-modal-portal) no pierde el foco ni se hace inerte', () => {
    montar()
    const portal = document.createElement('div')
    portal.setAttribute('data-modal-portal', '')
    portal.innerHTML = '<div tabindex="0" id="lista">lista</div>'
    document.body.appendChild(portal)
    const lista = document.getElementById('lista') as HTMLElement
    act(() => { lista.focus() })
    expect(document.activeElement?.id).toBe('lista')
    // Tab dentro del portal no lo gestiona el hook (la lista cierra y devuelve el foco por su cuenta).
    const e = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    document.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(false)
    expect(portal.hasAttribute('inert')).toBe(false)
  })

  it('un portal añadido antes de abrir el diálogo tampoco se vuelve inerte', () => {
    document.body.innerHTML = '<div data-modal-portal id="p"></div><div id="portal"></div>'
    function D() { const ref = useModalA11y<HTMLDivElement>(() => {}); return createElement('div', { ref }, createElement('button', null, 'x')) }
    const root = createRoot(document.getElementById('portal')!)
    act(() => { root.render(createElement(D)) })
    expect(document.getElementById('p')?.hasAttribute('inert')).toBe(false)
  })

  it('el contenedor de avisos (data-sin-inert) no se vuelve inerte', () => {
    document.body.innerHTML = '<div id="fondo"></div><div id="toasts" data-sin-inert><div class="t"><button>Deshacer</button></div></div><div id="portal"></div>'
    function D() { const ref = useModalA11y<HTMLDivElement>(() => {}); return createElement('div', { ref }, createElement('button', null, 'x')) }
    const root = createRoot(document.getElementById('portal')!)
    act(() => { root.render(createElement(D)) })
    expect(document.getElementById('toasts')?.hasAttribute('inert')).toBe(false)
    expect(document.getElementById('fondo')?.hasAttribute('inert')).toBe(true)
  })

  it('Escape llama a onClose', () => {
    const { onClose } = montar()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(onClose).toHaveBeenCalledOnce()
  })
})
