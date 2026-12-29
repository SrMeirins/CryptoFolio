// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { usePuntoTeclado, type TeclaPunto } from './usePuntoTeclado'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { document.body.innerHTML = '' })

type Control = ReturnType<typeof usePuntoTeclado>
function montar(total: number) {
  const ref: { c: Control | null } = { c: null }
  const raiz = createRoot(document.body.appendChild(document.createElement('div')))
  function P({ n }: { n: number }) { ref.c = usePuntoTeclado(n); return null }
  const pintar = (n: number) => act(() => { raiz.render(createElement(P, { n })) })
  pintar(total)
  return { ref, pintar }
}
const tecla = (key: string, extra: Partial<TeclaPunto> = {}): TeclaPunto & { evitada: boolean } => {
  const t = { key, altKey: true, evitada: false, preventDefault() { t.evitada = true }, ...extra }
  return t
}
const pulsar = (ref: { c: Control | null }, key: string, extra: Partial<TeclaPunto> = {}) => {
  const t = tecla(key, extra)
  let usada = false
  act(() => { usada = ref.c!.onKeyDown(t) })
  return { usada, evitada: t.evitada }
}

describe('usePuntoTeclado (#749)', () => {
  it('parte sin punto y la primera pulsación lee el último', () => {
    const { ref } = montar(5)
    expect(ref.c!.indice).toBeNull()
    expect(pulsar(ref, 'ArrowLeft').usada).toBe(true)
    expect(ref.c!.indice).toBe(4)
  })

  it('recorre con Alt+flechas sin salirse de los extremos y salta con Inicio y Fin', () => {
    const { ref } = montar(3)
    pulsar(ref, 'ArrowRight')
    pulsar(ref, 'ArrowRight')
    expect(ref.c!.indice).toBe(2)
    pulsar(ref, 'ArrowLeft'); pulsar(ref, 'ArrowLeft'); pulsar(ref, 'ArrowLeft')
    expect(ref.c!.indice).toBe(0)
    pulsar(ref, 'End')
    expect(ref.c!.indice).toBe(2)
    pulsar(ref, 'Home')
    expect(ref.c!.indice).toBe(0)
  })

  it('sin Alt (zoom) o con otros modificadores no consume la tecla', () => {
    const { ref } = montar(3)
    expect(pulsar(ref, 'ArrowLeft', { altKey: false })).toEqual({ usada: false, evitada: false })
    expect(pulsar(ref, 'ArrowLeft', { ctrlKey: true }).usada).toBe(false)
    expect(pulsar(ref, 'x').usada).toBe(false)
    expect(ref.c!.indice).toBeNull()
  })

  it('salir limpia el punto y una serie más corta acota el índice', () => {
    const { ref, pintar } = montar(10)
    pulsar(ref, 'End')
    expect(ref.c!.indice).toBe(9)
    pintar(4)
    expect(ref.c!.indice).toBe(3)
    act(() => ref.c!.salir())
    expect(ref.c!.indice).toBeNull()
  })

  it('sin puntos no hace nada', () => {
    const { ref } = montar(0)
    expect(pulsar(ref, 'End').usada).toBe(false)
  })
})
