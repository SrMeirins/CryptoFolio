import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { AvisoSinPrecio } from './AvisoSinPrecio'

// Aviso de activos sin cotización en P&L diario (#838). Datos sintéticos.
const html = (activos: string[] | undefined) => renderToStaticMarkup(<MemoryRouter><AvisoSinPrecio activos={activos} /></MemoryRouter>)

describe('AvisoSinPrecio', () => {
  it('sin activos no pinta nada', () => {
    expect(html(undefined)).toBe('')
    expect(html([])).toBe('')
  })

  it('nombra el activo, mantiene «0 €» unido y lleva a Ajustes', () => {
    const h = html(['AAA'])
    expect(h).toContain('data-notice="aviso"')
    expect(h).toContain('AAA')
    expect(h).toContain('0\u00a0€')
    expect(h).toContain('href="/settings?tab=assets"')
  })

  it('con muchos activos nombra los primeros y resume el resto', () => {
    const h = html(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7'])
    expect(h).toContain('A1, A2, A3, A4, A5')
    expect(h).not.toContain('A6')
    expect(h).toContain('y 2 más')
  })
})
