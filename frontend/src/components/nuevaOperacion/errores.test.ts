import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api/client'
import { avisoTrasGuardar, avisosDeGuardado, errorGuardado } from './errores'

// Error al guardar en «Nueva operación» (#551): mensaje propio que dice si se guardó y qué hacer.
describe('errorGuardado (#551)', () => {
  it('un rechazo del servidor (400) da el motivo, que no se guardó y cómo seguir, sin reintento', () => {
    const r = errorGuardado(new ApiError(400, 'Falta el importe en euros', {}), false)
    expect(r).toEqual({ titulo: 'No se ha guardado la operación', detalle: 'Falta el importe en euros. Vuelve atrás, corrígelo y guarda de nuevo.', reintentable: false })
  })
  it('un fallo del servidor (500) se puede reintentar', () => {
    expect(errorGuardado(new ApiError(500, 'Internal Server Error', {}), true)).toMatchObject({ reintentable: true, titulo: 'No se han guardado los cambios' })
  })
  it('sin conexión no se sabe si se guardó: se pide revisar Historial y no se ofrece reintentar (podría duplicarla)', () => {
    const r = errorGuardado(new TypeError('Failed to fetch'), false)
    expect(r.reintentable).toBe(false)
    expect(r.detalle).toContain('Revisa Historial')
  })
  it('al editar una que ya no existe lo dice', () => {
    expect(errorGuardado(new ApiError(404, 'Transacción no encontrada', {}), true).detalle).toContain('ya no existe')
  })
})

describe('avisos al guardar (#703, #704)', () => {
  const aviso = 'DUST, 1 feb 2024: la comisión supera lo cobrado en 4,50 €. La operación queda sin valor de transmisión y ese exceso aumenta su pérdida.'

  it('la comisión mayor que lo cobrado va a la pantalla final, sin aviso flotante', () => {
    expect(avisosDeGuardado({ avisos: [aviso] })).toEqual([aviso])
    expect(avisoTrasGuardar({ avisos: [aviso] } as { fifoError?: string }, false)).toBeNull()
  })

  it('sin nada que avisar, ni flotante ni avisos', () => {
    expect(avisoTrasGuardar({}, false)).toBeNull()
    expect(avisosDeGuardado({})).toEqual([])
  })

  it('sin recálculo, aviso flotante de recalcular y ningún aviso de la operación', () => {
    expect(avisoTrasGuardar({ fifoError: 'x' }, true)).toEqual({ titulo: 'Operación actualizada', detalle: expect.stringContaining('Ajustes, Datos, Mantenimiento') })
    expect(avisosDeGuardado({ fifoError: 'x', avisos: [aviso] })).toEqual([])
  })
})
