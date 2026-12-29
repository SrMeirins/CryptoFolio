import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PuntoActivoAnuncio, TablaGrafico } from './TablaGrafico'

// Alternativa accesible de los gráficos (#749). Datos sintéticos.
describe('TablaGrafico', () => {
  const filas = [
    { id: 1, etiqueta: '1 ene', celdas: ['10,00 €', '+1,00 €'] },
    { id: 2, etiqueta: '2 ene', celdas: ['12,00 €', '+3,00 €'] },
  ]
  const h = renderToStaticMarkup(<TablaGrafico caption="Serie" columnas={['P&L', 'Acumulado']} filas={filas} />)

  it('está oculta a la vista pero en el árbol de accesibilidad, con una fila por punto', () => {
    expect(h).toContain('class="sr-only"')
    expect(h.match(/<tr>/g)).toHaveLength(3)
    expect(h).toContain('<caption>Serie</caption>')
  })

  it('coincide con la serie, valor a valor y en orden', () => {
    const celdas = [...h.matchAll(/<td>([^<]*)<\/td>/g)].map(m => m[1])
    expect(celdas).toEqual(filas.flatMap(f => f.celdas))
    expect([...h.matchAll(/<th scope="row">([^<]*)<\/th>/g)].map(m => m[1])).toEqual(['1 ene', '2 ene'])
  })

  it('el anuncio es una región status y queda vacío sin punto activo', () => {
    expect(renderToStaticMarkup(<PuntoActivoAnuncio texto={null} />)).toContain('role="status"')
    expect(renderToStaticMarkup(<PuntoActivoAnuncio texto="2 ene: 12,00 €" />)).toContain('2 ene: 12,00 €')
  })
})
