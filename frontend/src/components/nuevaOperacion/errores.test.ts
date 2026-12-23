import { describe, expect, it } from 'vitest'
import { ApiError } from '../../api/client'
import { errorGuardado } from './errores'

// Error al guardar en «Nueva operación» (#551): mensaje propio que dice si se guardó y qué hacer.
describe('errorGuardado (#551)', () => {
  it('un rechazo del servidor (400) da el motivo, que no se guardó y cómo seguir, sin reintento', () => {
    const r = errorGuardado(new ApiError(400, 'Falta el importe en euros', {}), false)
    expect(r).toEqual({ titulo: 'No se ha guardado la operación', detalle: 'Falta el importe en euros. Vuelve atrás, corrígelo y guarda de nuevo.', reintentable: false })
  })
  it('un rechazo por fecha imposible o activo fuera del catálogo (#720) muestra el mensaje del servidor', () => {
    const r = errorGuardado(new ApiError(400, 'La fecha no puede ser anterior al 1 de enero de 2009', {}), false)
    expect(r.detalle).toBe('La fecha no puede ser anterior al 1 de enero de 2009. Vuelve atrás, corrígelo y guarda de nuevo.')
    expect(r.reintentable).toBe(false)
  })
  it('un fallo del servidor (500) se puede reintentar', () => {
    expect(errorGuardado(new ApiError(500, 'Internal Server Error', {}), true)).toMatchObject({ reintentable: true, titulo: 'No se han guardado los cambios' })
  })
  it('sin conexión no se sabe si se guardó, y remite a Historial sin prometer que no se duplica (#713)', () => {
    const r = errorGuardado(new TypeError('Failed to fetch'), false)
    expect(r.reintentable).toBe(true)
    expect(r.detalle).toBe('No se sabe si se guardó la operación. Revisa Historial y, si no aparece, puedes reintentarlo.')
    expect(errorGuardado(new Error('Tiempo de espera agotado (30s)'), true).detalle).toBe('No se sabe si se guardaron los cambios. Revisa Historial y, si no aparecen, puedes reintentarlo.')
  })
  it('al editar una que ya no existe lo dice', () => {
    expect(errorGuardado(new ApiError(404, 'Transacción no encontrada', {}), true).detalle).toContain('ya no existe')
  })
})
