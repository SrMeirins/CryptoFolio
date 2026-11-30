import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { RecuentoRetiradas, retiradasQueCompleta } from './RecuentoRetiradas'
import { RetiradasCard } from './RetiradasCard'
import type { RetiroExistente } from './types'

// Recuento de retiradas en la vista previa (#659). Datos sintéticos.
const existente = { id: 'a' } as RetiroExistente

describe('retiradasQueCompleta', () => {
  it('suma las emparejadas del lote y los retiros ya importados que se completan', () => {
    expect(retiradasQueCompleta({ retiradas: { filas: 5, emparejadas: 2, retiros: 4 }, existentes: [existente, existente, existente] })).toBe(5)
  })
  it('sin historial ni existentes es cero', () => {
    expect(retiradasQueCompleta({})).toBe(0)
    expect(retiradasQueCompleta({ retiradas: null })).toBe(0)
  })
})

describe('RecuentoRetiradas', () => {
  it('muestra el número y concuerda en singular y plural', () => {
    expect(renderToStaticMarkup(<RecuentoRetiradas preview={{ existentes: [existente] }} />)).toContain('1 retirada</span>')
    expect(renderToStaticMarkup(<RecuentoRetiradas preview={{ retiradas: { filas: 3, emparejadas: 3, retiros: 3 } }} />)).toContain('3 retiradas</span>')
  })
})

describe('nombre de archivo en la vista previa (#659)', () => {
  it('el HTML del nombre se muestra como texto literal', () => {
    const html = renderToStaticMarkup(
      <RetiradasCard resumen={{ filas: 1, emparejadas: 1, retiros: 1 }} nombre="<img src=x onerror=alert(1)>.csv" cargando={false} onAnadir={() => {}} onQuitar={() => {}} />,
    )
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })
})
