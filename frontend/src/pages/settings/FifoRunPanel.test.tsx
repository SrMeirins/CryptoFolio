import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { FifoRunPanel } from './FifoRunPanel'
import type { FifoRunState } from '../../hooks/useRunFifoStream'

// Resumen del recálculo en Ajustes: comisión mayor que lo cobrado (#704). Datos sintéticos.
const sum = { lots: 1, openLots: 1, consumptions: 1, shortfalls: 0, netGainEur: 0 }
const hecho = (comisionesMayores: { asset: string; fecha: string; excesoEur: number }[]): FifoRunState =>
  ({ status: 'done', before: sum, after: sum, diff: { ...sum, lots: 0, openLots: 0, consumptions: 0 }, errors: 0, warnings: comisionesMayores.length, comisionesMayores })

describe('FifoRunPanel: comisión mayor que lo cobrado (#704)', () => {
  it('lista el activo, la fecha y el exceso de cada operación', () => {
    const html = renderToStaticMarkup(<FifoRunPanel state={hecho([{ asset: 'DUST', fecha: '2024-02-01', excesoEur: 4.5 }])} />)
    expect(html).toContain('Comisión mayor que lo cobrado')
    expect(html).toMatch(/DUST, 1 feb 2024: 4,50\s€ de exceso/)
  })

  it('a partir de 10, el resto en un recuento', () => {
    const muchas = Array.from({ length: 12 }, (_, i) => ({ asset: `A${i}`, fecha: '2024-02-01', excesoEur: 1 }))
    const html = renderToStaticMarkup(<FifoRunPanel state={hecho(muchas)} />)
    expect(html.match(/<li>/g)).toHaveLength(10)
    expect(html).toContain('Y 2 más.')
  })

  it('sin comisiones mayores, no aparece', () => {
    expect(renderToStaticMarkup(<FifoRunPanel state={hecho([])} />)).not.toContain('Comisión mayor')
  })
})
