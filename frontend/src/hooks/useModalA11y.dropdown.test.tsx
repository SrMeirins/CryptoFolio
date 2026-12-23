// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, createElement, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Dropdown } from '../components/ui/Dropdown'
import { useModalA11y } from './useModalA11y'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

Element.prototype.scrollIntoView = () => {}

// Integración (#746): un Dropdown real (lista en portal de <body>) dentro del diálogo del hook.
afterEach(() => { document.body.innerHTML = '' })

const OPCIONES = [{ value: 'a', label: 'Uno' }, { value: 'b', label: 'Dos' }, { value: 'c', label: 'Tres' }]

function montar() {
  document.body.innerHTML = '<div id="fondo"><button id="menu">menu</button></div><div id="raiz"></div>'
  const onClose = vi.fn()
  function Dialogo() {
    const ref = useModalA11y<HTMLDivElement>(onClose)
    const [valor, setValor] = useState('a')
    return createElement('div', { ref, role: 'dialog' },
      createElement('button', { id: 'antes' }, 'antes'),
      createElement(Dropdown<string>, { label: 'Elegir', value: valor, options: OPCIONES, onChange: setValor, id: 'dd' }),
      createElement('button', { id: 'despues' }, 'despues'))
  }
  const root = createRoot(document.getElementById('raiz')!)
  act(() => { root.render(createElement(Dialogo)) })
  return { onClose }
}

const tecla = (key: string, shiftKey = false) => {
  const e = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })
  act(() => { (document.activeElement ?? document.body).dispatchEvent(e) })
  return e
}
const abrir = async () => {
  const dd = document.getElementById('dd') as HTMLElement
  act(() => { dd.focus() })
  tecla('Enter')
  await act(async () => { await new Promise(r => requestAnimationFrame(() => r(null))) })
}
const lista = () => document.querySelector<HTMLElement>('[role="listbox"]')

describe('useModalA11y con Dropdown real', () => {
  it('Enter abre, las flechas mueven, Enter elige y el foco vuelve al disparador', async () => {
    montar()
    await abrir()
    expect(lista()).not.toBeNull()
    expect(document.activeElement).toBe(lista())
    tecla('ArrowDown')
    tecla('Enter')
    expect(lista()).toBeNull()
    expect(document.activeElement?.id).toBe('dd')
    expect(document.getElementById('dd')?.textContent).toContain('Dos')
  })

  it('Tab y Shift+Tab con la lista abierta la cierran y dejan el foco en el disparador, dentro del diálogo', async () => {
    montar()
    for (const shift of [false, true]) {
      await abrir()
      expect(document.activeElement).toBe(lista())
      const e = tecla('Tab', shift)
      expect(e.defaultPrevented).toBe(true)
      expect(lista()).toBeNull()
      expect(document.activeElement?.id).toBe('dd')
    }
  })

  it('Escape cierra solo la lista y no el diálogo', async () => {
    const { onClose } = montar()
    await abrir()
    tecla('Escape')
    expect(lista()).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(document.activeElement?.id).toBe('dd')
    tecla('Escape')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('la lista abierta no pierde el foco por el focusin del hook', async () => {
    montar()
    await abrir()
    expect(document.activeElement).toBe(lista())
    expect(lista()?.closest('[inert]')).toBeNull()
  })
})
