import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api/client'
import { avisoTrasGuardar, errorGuardado } from './errores'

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

describe('avisoTrasGuardar (#703, #704)', () => {
  const aviso = 'DUST, 1 feb 2024: la comisión supera lo cobrado en 4,50 €. La operación queda sin valor de transmisión y ese exceso aumenta su pérdida.'

  it('sin nada que avisar, ningún aviso', () => {
    expect(avisoTrasGuardar({}, false)).toBeNull()
    expect(avisoTrasGuardar({ avisos: [] }, true)).toBeNull()
  })

  it('una comisión mayor que lo cobrado se avisa al guardar, con su texto', () => {
    expect(avisoTrasGuardar({ avisos: [aviso] }, false)).toEqual({ titulo: 'Operación guardada', detalle: aviso })
    expect(avisoTrasGuardar({ avisos: [aviso] }, true)?.titulo).toBe('Operación actualizada')
  })

  it('sin recálculo, manda el aviso de recalcular', () => {
    expect(avisoTrasGuardar({ fifoError: 'x', avisos: [aviso] }, false)?.detalle).toContain('Ajustes, Datos, Mantenimiento')
  })
})
