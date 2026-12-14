import { describe, expect, it } from 'vitest'
import { exigirExito } from './exigirExito'

describe('exigirExito (#703)', () => {
  it('devuelve la respuesta si la acción se completó', () => {
    const r = { success: true, fifo: null }
    expect(exigirExito(r, 'x')).toBe(r)
  })

  it('con success:false lanza el aviso del servidor, o el texto por defecto', () => {
    expect(() => exigirExito({ success: false, fifoError: 'La operación no se ha borrado.' }, 'x')).toThrow('La operación no se ha borrado.')
    expect(() => exigirExito({ success: false }, 'No se completó.')).toThrow('No se completó.')
  })
})
