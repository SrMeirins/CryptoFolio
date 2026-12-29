import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CoberturaPanel } from './CoberturaPanel'
import type { CoberturaExchange } from './types'

// Insignia, rejilla y botón de detalle cuentan lo mismo (#726). Datos sintéticos.
const c: CoberturaExchange = {
  exchange: 'binance', desde: '2026-08-05', hasta: '2026-10-20',
  tramos: [{ desde: '2026-08-05', hasta: '2026-10-20', transacciones: 9, importaciones: [{ importId: 'a', archivo: 'a.csv', nuevo: false, desde: '2026-08-05', hasta: '2026-10-20' }] }],
  huecos: [{ desde: '2026-09-10', hasta: '2026-09-30', dias: 21, revisionId: null }],
  pendiente: { desde: '2026-10-21', hasta: '2026-12-10', dias: 51, revisionId: null },
  meses: [{ mes: '2026-08', n: 3 }, { mes: '2026-10', n: 2 }],
  ultimaImportacion: '2026-10-21T10:00:00Z',
}

function pintar(datos: CoberturaExchange[]) {
  const qc = new QueryClient()
  qc.setQueryData(['cobertura'], datos)
  return renderToStaticMarkup(<QueryClientProvider client={qc}><CoberturaPanel onVerGuia={() => {}} /></QueryClientProvider>)
}

describe('CoberturaPanel (#726)', () => {
  it('la insignia, las casillas «falta» y el botón dan el mismo recuento', () => {
    const html = pintar([c])
    const casillas = (html.match(/: falta importar</g) ?? []).length
    expect(casillas).toBe(4)
    expect(html).toContain('Faltan 4 meses')
    expect(html).toContain('Qué falta (4 meses)')
  })
  it('con un solo mes pendiente usa el singular', () => {
    const html = pintar([{ ...c, huecos: [], pendiente: { desde: '2026-10-21', hasta: '2026-10-25', dias: 5, revisionId: null } }])
    expect(html).toContain('Faltan 1 mes<')
    expect(html).toContain('Qué falta (1 mes)')
  })
})
