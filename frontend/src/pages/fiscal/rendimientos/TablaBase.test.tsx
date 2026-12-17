import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TablaBase } from './TablaBase'
import type { RendimientoEvent } from '../types'

// Rendimiento sin precio en la tabla de Fiscal (#707): no se muestra como 0 €. Datos sintéticos.
const r = (txId: string, valorEur: number, sinPrecio: boolean): RendimientoEvent => ({
  fecha: '2024-04-01', fechaHora: '2024-04-01T10:00:00Z', tipo: 'staking', base: 'ahorro', activo: 'SINT', cantidad: 3,
  valorEur, wallet: 'Wallet A', txId, operacion: 'STAKING_REWARD', precioEur: sinPrecio ? null : valorEur / 3, sinPrecio, estado: null,
} as RendimientoEvent)
const render = (filas: RendimientoEvent[]) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><TablaBase rendimientos={filas} caption="Rendimientos" onAyuda={() => {}} /></MemoryRouter>
  </QueryClientProvider>,
)

describe('TablaBase con rendimientos sin precio (#707)', () => {
  it('marca «Sin precio» con enlace a Importación en lugar de 0,00 €', () => {
    const html = render([r('a', 30, false), r('b', 0, true)])
    expect(html).toMatch(/<a [^>]*href="\/import"[^>]*>Sin precio<\/a>/)
    expect(html).toContain('del 1 abr 2024 en Importación')
    // Total con la nota de los que no suman.
    expect(html).toContain('(1 sin precio)')
    expect(html).toContain('30,00')
    expect(html).not.toMatch(/>0,00\s?€</)
  })

  it('si ninguno tiene precio, el total es «-», no 0,00 €', () => {
    const html = render([r('b', 0, true)])
    expect(html).not.toContain('0,00')
    expect(html).toMatch(/>-<\/span>/)
  })

  it('sin ningún rendimiento el total es 0,00 €, no «-»: «-» solo si hay rendimientos y ninguno tiene precio', () => {
    const html = render([])
    expect(html).toContain('0,00')
    expect(html).not.toMatch(/>-<\/span>/)
    expect(html).not.toContain('sin precio')
  })
})
