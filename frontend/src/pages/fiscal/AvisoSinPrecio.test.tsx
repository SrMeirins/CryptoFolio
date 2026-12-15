import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AvisoSinPrecio, ListaSinPrecio } from './AvisoSinPrecio'
import { MAX_SIN_PRECIO, tituloSinPrecio } from './sinPrecio'
import type { OperacionSinPrecio } from './types'

// Aviso de operaciones valoradas sin precio en Fiscal (#706). Datos sintéticos.
const render = (total: number, rendimientos = 0) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><AvisoSinPrecio year={2024} total={total} rendimientos={rendimientos} /></MemoryRouter>
  </QueryClientProvider>,
)
const op = (i: number): OperacionSinPrecio => ({ id: `id-${i}`, fecha: '2024-02-01', tipo: 'STAKING_REWARD', activos: ['BBB'] })

describe('AvisoSinPrecio (#706)', () => {
  it('con operaciones sin precio aparece el aviso con el recuento, sin bloquear nada', () => {
    const html = render(3)
    expect(html).toContain('data-notice="aviso"')
    expect(html).toContain('3 operaciones valoradas a 0 € por falta de precio')
    expect(html).toContain('las cifras de 2024 son provisionales')
    expect(html).toContain('Ver las operaciones')
    expect(html).toContain('aria-expanded="false"')
    // El recálculo está en Ajustes, Datos, Mantenimiento.
    expect(html).toMatch(/<a [^>]*href="\/settings\?tab=datos"[^>]*>Ajustes, Datos, Mantenimiento<\/a>/)
    // Sin rendimientos sin precio no se manda a Importación (#707).
    expect(html).not.toContain('href="/import"')
    // Subrayado, no solo color: está dentro de un bloque de texto (WCAG 1.4.1).
    expect(html).toMatch(/<a [^>]*class="[^"]*\bunderline\b[^"]*"[^>]*href="\/settings\?tab=datos"|<a [^>]*href="\/settings\?tab=datos"[^>]*class="[^"]*\bunderline\b/)
  })

  it('con rendimientos entre las operaciones, añade dónde se indica su precio (#707)', () => {
    const html = render(3, 1)
    expect(html).toContain('3 operaciones valoradas a 0 € por falta de precio')
    expect(html).toContain('el del rendimiento sin precio, en')
    expect(html).toMatch(/<a [^>]*href="\/import"[^>]*>Importación<\/a>/)
  })

  it('si todas son rendimientos, título y frase propios: sin «valorada a 0 €» ni «recalcula el FIFO» (#707)', () => {
    const html = render(2, 2)
    expect(html).toContain('2 rendimientos sin precio')
    expect(html).toContain('no suman en las cifras de 2024 hasta que indiques su precio en')
    expect(html).toMatch(/<a [^>]*href="\/import"[^>]*>Importación<\/a>/)
    expect(html).not.toContain('valorad')
    expect(html).not.toContain('recalcula')
  })

  it('con 0 no aparece', () => {
    expect(render(0)).toBe('')
  })

  it('el título va en singular con una operación', () => {
    expect(tituloSinPrecio(1)).toBe('1 operación valorada a 0 € por falta de precio')
    expect(tituloSinPrecio(1200)).toBe('1.200 operaciones valoradas a 0 € por falta de precio')
  })

  it('cada operación enlaza a su fila de Historial, con fecha, tipo y activo', () => {
    const html = renderToStaticMarkup(<MemoryRouter><ListaSinPrecio operaciones={[op(1)]} /></MemoryRouter>)
    expect(html).toContain('href="/history?tx=id-1"')
    // Zona pulsable de al menos 24 px de alto (WCAG 2.5.8).
    expect(html).toMatch(/<a [^>]*class="[^"]*min-h-6[^"]*"[^>]*href="\/history\?tx=id-1"|<a [^>]*href="\/history\?tx=id-1"[^>]*class="[^"]*min-h-6/)
    expect(html).toContain('aria-label="Ver en Historial: Staking de BBB del 1 feb 2024"')
  })

  it(`a partir de ${MAX_SIN_PRECIO}, el resto en un recuento`, () => {
    const html = renderToStaticMarkup(<MemoryRouter><ListaSinPrecio operaciones={Array.from({ length: MAX_SIN_PRECIO + 2 }, (_, i) => op(i))} /></MemoryRouter>)
    expect(html.match(/<li>/g)).toHaveLength(MAX_SIN_PRECIO)
    expect(html).toContain('Y 2 más.')
  })
})
