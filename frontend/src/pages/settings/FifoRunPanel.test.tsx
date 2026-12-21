import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup as renderSinRouter } from 'react-dom/server'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { FifoRunPanel } from './FifoRunPanel'
import type { FifoRunState } from '../../hooks/useRunFifoStream'

const renderToStaticMarkup = (el: ReactElement) => renderSinRouter(<MemoryRouter>{el}</MemoryRouter>)

// Resumen del recálculo en Ajustes: comisión mayor que lo cobrado (#704). Datos sintéticos.
const sum = { lots: 1, openLots: 1, consumptions: 1, shortfalls: 0, sinPrecio: 0, netGainEur: 0 }
const hecho = (comisionesMayores: { asset: string; fecha: string; excesoEur: number }[]): FifoRunState =>
  ({ status: 'done', before: sum, after: sum, diff: { ...sum, lots: 0, openLots: 0, consumptions: 0 }, errors: 0, warnings: comisionesMayores.length, comisionesMayores })

describe('FifoRunPanel: comisión mayor que lo cobrado (#704)', () => {
  it('lista el activo, la fecha y el exceso de cada operación', () => {
    const html = renderToStaticMarkup(<FifoRunPanel state={hecho([{ asset: 'DUST', fecha: '2024-02-01', excesoEur: 4.5 }])} />)
    expect(html).toContain('Comisión mayor que lo cobrado')
    expect(html).toMatch(/DUST<\/a>, 1 feb 2024: 4,50\s€ de exceso/)
    // Cada activo enlaza a Historial, como en el resumen de importación.
    expect(html).toContain('href="/history?buscar=DUST"')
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

describe('FifoRunPanel: operaciones sin precio (#706)', () => {
  it('el recuento de operaciones valoradas sin precio va en la tabla antes y después', () => {
    const despues = { ...sum, sinPrecio: 3 }
    const html = renderToStaticMarkup(<FifoRunPanel state={{ status: 'done', before: sum, after: despues, diff: { ...sum, lots: 0, openLots: 0, consumptions: 0, sinPrecio: 3 }, errors: 0, warnings: 3, comisionesMayores: [] }} />)
    expect(html).toMatch(/data-fifo="sinPrecio".*?Sin precio.*?>0<.*?>3<.*?>\+3</s)
  })
})

describe('FifoRunPanel: plusvalía económica (#708)', () => {
  it('la rotula como económica: incluye las pérdidas que en Fiscal no computan', () => {
    expect(renderToStaticMarkup(<FifoRunPanel state={hecho([])} />)).toContain('Plusvalía neta (económica)')
  })
})
