import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { UnknownOperationsCard } from './UnknownOperationsCard'
import { textoFilas } from './textoFilas'

// Cuántas filas tiene cada tipo desconocido (#829). Datos sintéticos.
describe('UnknownOperationsCard', () => {
  const muestra = (filas: number) => ({ 'Rare Bonus': { timestamp: '2024-03-10T10:00:00.000Z', asset: 'ABC', amount: 5, originalLabel: 'Rare Bonus', filas } })
  const pinta = (filas: number) => renderToStaticMarkup(
    <UnknownOperationsCard unknownOperations={['Rare Bonus']} resolvedOps={{}} unknownOperationSamples={muestra(filas)} onIgnoreOp={() => {}} onCatalog={() => {}} />,
  )

  it('muestra cuántas filas tiene el tipo', () => {
    expect(pinta(3)).toContain('3 filas de este tipo')
    expect(pinta(1)).toContain('1 fila de este tipo')
  })
})

describe('textoFilas', () => {
  it('singular, plural y separador de miles', () => {
    expect(textoFilas(1)).toBe('1 fila')
    expect(textoFilas(2)).toBe('2 filas')
    expect(textoFilas(12000)).toBe('12.000 filas')
  })
})
