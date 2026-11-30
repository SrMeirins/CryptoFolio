import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { guardarPreferenciaVista, type PreferenciaVista } from './usePreferenciaVistaHistorial'

const { setConfig } = vi.hoisted(() => ({ setConfig: vi.fn() }))
vi.mock('../api/portfolio', () => ({ portfolioApi: { getConfig: vi.fn(), setConfig } }))
vi.mock('./useToast', () => ({ useToast: vi.fn() }))

// Preferencia sintética con lista blanca: solo 'a' o 'b'.
const PREF: PreferenciaVista<'a' | 'b'> = {
  clave: 'pref_prueba',
  leer: c => (c?.pref_prueba === 'b' ? 'b' : 'a'),
  serializar: v => v,
  errorGuardado: 'No se pudo guardar',
}

describe('preferencia de vista del Historial', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it('leer devuelve el guardado y el predeterminado si falta', () => {
    expect(PREF.leer({ pref_prueba: 'b' })).toBe('b')
    expect(PREF.leer(undefined)).toBe('a')
  })

  it('leer ignora un valor fuera de la lista blanca', () => {
    expect(PREF.leer({ pref_prueba: '<script>' })).toBe('a')
  })

  it('guardar escribe el valor serializado en la clave y en la caché', async () => {
    setConfig.mockResolvedValue(undefined)
    const qc = new QueryClient()
    qc.setQueryData(['config'], { otra: 'x' })
    const avisar = vi.fn()
    await guardarPreferenciaVista(qc, PREF, 'b', avisar)
    expect(setConfig).toHaveBeenCalledWith('pref_prueba', 'b')
    expect(avisar).not.toHaveBeenCalled()
    expect(qc.getQueryData<Record<string, string>>(['config'])).toMatchObject({ otra: 'x', pref_prueba: 'b' })
  })

  it('si el guardado falla revierte la caché y avisa', async () => {
    const fallo = new Error('fallo')
    setConfig.mockRejectedValue(fallo)
    const qc = new QueryClient()
    qc.setQueryData(['config'], { pref_prueba: 'a' })
    const avisar = vi.fn()
    await guardarPreferenciaVista(qc, PREF, 'b', avisar)
    expect(avisar).toHaveBeenCalledWith('No se pudo guardar', fallo)
    expect(qc.getQueryData(['config'])).toEqual({ pref_prueba: 'a' })
  })
})
