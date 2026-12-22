import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AvisoDeficit } from './AvisoDeficit'
import { ListaSinPrecio } from './AvisoSinPrecio'
import { avisoExportDeficit, efectoDeficit, tituloDeficit } from './deficits'

// Aviso de operaciones con lotes insuficientes en Fiscal (#709). Datos sintéticos.
const render = (total: number, costeCero = 0) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter><AvisoDeficit year={2024} total={total} costeCero={costeCero} /></MemoryRouter>
  </QueryClientProvider>,
)

describe('AvisoDeficit (#709)', () => {
  it('dice cuántas son, que el resultado puede estar infravalorado y dónde se arregla', () => {
    const html = render(3)
    expect(html).toContain('data-notice="aviso"')
    expect(html).toContain('3 operaciones con lotes insuficientes en el ejercicio')
    expect(html).toContain('El resultado de 2024 puede estar infravalorado')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('href="/import"')
    expect(html).toContain('href="/settings?tab=fiscal"')
  })

  it('con todas computadas con coste 0 ya no dice que esté infravalorado', () => {
    const html = render(2, 2)
    expect(html).toContain('computado con coste 0')
    expect(html).not.toContain('infravalorado')
  })

  it('con parte de ellas computadas con coste 0, dice cuántas', () => {
    expect(efectoDeficit(3, 1, 2024)).toContain('en 1 de ellas')
  })

  it('con 0 no aparece y con una va en singular', () => {
    expect(render(0)).toBe('')
    expect(tituloDeficit(1)).toBe('1 operación con lotes insuficientes en el ejercicio')
  })

  it('el diálogo de exportar lo avisa solo si hay alguna', () => {
    expect(avisoExportDeficit(0, 0, 2024)).toBeNull()
    expect(avisoExportDeficit(2, 0, 2024)).toMatch(/^2 operaciones con lotes insuficientes en el ejercicio\. .*infravalorado/)
  })

  it('la lista enlaza a Historial con su propio nombre accesible', () => {
    const html = renderToStaticMarkup(<MemoryRouter><ListaSinPrecio etiqueta="Operaciones con lotes insuficientes" operaciones={[{ id: 'x', fecha: '2024-02-01', tipo: 'SELL', activos: ['AAA'] }]} /></MemoryRouter>)
    expect(html).toContain('aria-label="Operaciones con lotes insuficientes"')
    expect(html).toContain('href="/history?tx=x"')
  })
})
