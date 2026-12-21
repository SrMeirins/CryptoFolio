import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { YearCards } from './YearCards'
import type { YearOverview } from './types'

// Línea «No computable» de la tarjeta anual (#708). Datos sintéticos.
const anio = (p: Partial<YearOverview>): YearOverview => ({
  year: 2025, esAnioEnCurso: false, totalGanancias: 100, totalPerdidas: -20, netoPatrimonial: 80, numOperaciones: 4,
  totalRendimientos: 0, base: 80, cuota: 15.2, ...p,
})
const html = (o: YearOverview) => renderToStaticMarkup(
  <YearCards years={[2025]} activeYear={2025} overview={[o]} declarados={new Set()} onSelect={() => {}} />)

describe('YearCards: pérdidas no computables', () => {
  it('la muestra cuando la hay', () => {
    expect(html(anio({ totalNoComputable: -150 }))).toMatch(/No computable: <span class="mono">-150,00\s€/)
  })
  it('sin ellas, no hay línea', () => {
    expect(html(anio({ totalNoComputable: 0 }))).not.toContain('No computable')
    expect(html(anio({}))).not.toContain('No computable')
  })
})
