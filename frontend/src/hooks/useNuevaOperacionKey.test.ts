import { describe, it, expect } from 'vitest'
import { esAtajoNuevaOperacion } from './useNuevaOperacionKey'

const tecla = (extra: Partial<KeyboardEvent> = {}) => ({ key: 'n', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, defaultPrevented: false, ...extra })

describe('esAtajoNuevaOperacion (#551)', () => {
  it('actúa con N y n sin modificadores', () => {
    expect(esAtajoNuevaOperacion(tecla(), null, false)).toBe(true)
    expect(esAtajoNuevaOperacion(tecla({ key: 'N' }), null, false)).toBe(true)
  })
  it('no actúa con otra tecla, con modificadores ni con un diálogo abierto', () => {
    expect(esAtajoNuevaOperacion(tecla({ key: 'm' }), null, false)).toBe(false)
    expect(esAtajoNuevaOperacion(tecla({ ctrlKey: true }), null, false)).toBe(false)
    expect(esAtajoNuevaOperacion(tecla({ metaKey: true }), null, false)).toBe(false)
    expect(esAtajoNuevaOperacion(tecla(), null, true)).toBe(false)
    expect(esAtajoNuevaOperacion(tecla({ defaultPrevented: true }), null, false)).toBe(false)
  })
  it('no actúa mientras se escribe en un campo', () => {
    // Sin DOM en este entorno: basta lo que consultan los atajos del elemento activo.
    const campo = (tagName: string) => ({ tagName, closest: () => null }) as unknown as Element
    expect(esAtajoNuevaOperacion(tecla(), campo('INPUT'), false)).toBe(false)
    expect(esAtajoNuevaOperacion(tecla(), campo('TEXTAREA'), false)).toBe(false)
    expect(esAtajoNuevaOperacion(tecla(), campo('BUTTON'), false)).toBe(true)
  })
})
