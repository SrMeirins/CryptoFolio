import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { FilasExcluidas } from './FilasExcluidas'
import type { FilaExcluida } from './types'

const fila = (over: Partial<FilaExcluida>): FilaExcluida =>
  ({ fila: 3, tipo: 'inventado', motivo: 'tipo_desconocido', fecha: '2026-03-11 11:00:00.000', activo: 'SINT', importe: 5, ...over })

describe('FilasExcluidas (#710)', () => {
  it('no pinta nada sin filas', () => {
    expect(renderToStaticMarkup(<FilasExcluidas filas={[]} />)).toBe('')
  })

  it('nombra el motivo, el tipo y cada fila afectada', () => {
    const html = renderToStaticMarkup(<FilasExcluidas filas={[fila({}), fila({ fila: 5, activo: 'OTRO', importe: 2 })]} />)
    expect(html).toContain('2 filas no se importan')
    expect(html).toContain('Tipo «inventado» no reconocido: filas 3 y 5')
    expect(html).toContain('Fila 3 · 11 mar 2026, 11:00 · 5 SINT')
    expect(html).toContain('Fila 5 · 11 mar 2026, 11:00 · 2 OTRO')
    expect(html).toContain('Nueva operación')
  })

  it('sin nada más que importar no promete que «el resto» se importa', () => {
    const html = renderToStaticMarkup(<FilasExcluidas filas={[fila({})]} sinResto />)
    expect(html).not.toContain('El resto del archivo')
    expect(html).toContain('Puedes registrarlas a mano con «Nueva operación» en Historial.')
    expect(renderToStaticMarkup(<FilasExcluidas filas={[fila({})]} />)).toContain('El resto del archivo se importa igualmente')
  })

  it('con muchas filas lista solo las primeras y ofrece «Ver todas»', () => {
    const muchas = Array.from({ length: 25 }, (_, i) => fila({ fila: i + 2 }))
    const html = renderToStaticMarkup(<FilasExcluidas filas={muchas} />)
    expect(html).toContain('25 filas no se importan')
    expect(html).toContain('filas 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 y 15 más')
    expect(html).toContain('Fila 11 ·')
    expect(html).not.toContain('Fila 12 ·')
    expect(html).toContain('Ver todas (25)')
    expect(renderToStaticMarkup(<FilasExcluidas filas={muchas.slice(0, 10)} />)).not.toContain('Ver todas')
  })

  it('en un lote dice de qué archivo es; sin importe ni fecha legible no inventa nada', () => {
    const html = renderToStaticMarkup(<FilasExcluidas filas={[
      fila({ motivo: 'fecha_invalida', tipo: 'deposit', fecha: 'mala 10:00:00', importe: null, archivo: 'a.csv' }),
    ]} />)
    expect(html).toContain('Una fila no se importa')
    expect(html).toContain('a.csv: fecha u hora no válidas («deposit»): fila 3')
    expect(html).toContain('Fila 3 · mala 10:00:00 · SINT')
  })
})
