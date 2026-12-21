import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastContext, type ToastContextValue } from '../../../components/toastContext'
import { agruparOperaciones } from '../../../utils/operacionesTabla'
import type { FiscalEvent } from '../types'
import { PerdidaNoComputable } from './PerdidaNoComputable'
import { etiquetaNoComputa, importeNoComputable, textoNoComputable } from './textoNoComputable'
import { Resultado } from '../FiscalEventRow'

// Pérdida no computable en la tabla de Operaciones (#708). Datos sintéticos.
const ev = (p: Partial<FiscalEvent>): FiscalEvent => ({
  fecha: '2025-03-01', tipo: 'LOST', activoTransmitido: 'AAA', activoRecibido: null, cantidadTransmitida: 1,
  contrapartidaClave: '', contrapartidaDescripcion: '', valorTransmisionEur: 0, gastosTransmisionEur: 0,
  valorAdquisicionEur: 100, gastosAdquisicionEur: 0, gananciaPerdidaEur: -100, wallet: 'W', txId: 't1', eventId: 'e1', ...p,
})
const toast = { addToast: () => {}, success: () => {}, error: () => {}, warning: () => {}, info: () => {}, fail: () => {} } satisfies ToastContextValue
const html = (e: FiscalEvent[]) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <ToastContext.Provider value={toast}><PerdidaNoComputable op={agruparOperaciones(e)[0]} /></ToastContext.Provider>
  </QueryClientProvider>,
)

describe('Resultado con «no computa»', () => {
  it('la etiqueta distingue si no computa toda la operación o solo parte', () => {
    const nc = ev({ noComputable: true })
    expect(etiquetaNoComputa(agruparOperaciones([nc])[0])).toBe('no computa')
    expect(etiquetaNoComputa(agruparOperaciones([nc, ev({ eventId: 'e2', gananciaPerdidaEur: 10 })])[0])).toBe('parte no computa')
    expect(etiquetaNoComputa(agruparOperaciones([ev({})])[0])).toBeNull()
  })
  it('tono neutro con la etiqueta; sin ella, el de pérdida', () => {
    const h = renderToStaticMarkup(<Resultado gp={-100} noComputa="no computa" />)
    expect(h).toContain('no computa')
    expect(h).not.toContain('text-negative')
    expect(renderToStaticMarkup(<Resultado gp={-100} />)).toContain('text-negative')
  })
})

describe('PerdidaNoComputable', () => {
  it('una donación con pérdida: nota con el importe y sin interruptor', () => {
    const [op] = agruparOperaciones([ev({ tipo: 'GIFT_SENT', gananciaPerdidaEur: -40, noComputable: true }), ev({ tipo: 'GIFT_SENT', eventId: 'e2', gananciaPerdidaEur: 10 })])
    expect(importeNoComputable(op)).toBe(-40)
    expect(textoNoComputable(op)).toMatch(/^-40,00\s€ no computa: es la pérdida de una donación \(art\. 33\.5 LIRPF\)\.$/)
    expect(html([ev({ tipo: 'GIFT_SENT', noComputable: true })])).not.toContain('role="switch"')
  })
  it('una pérdida sin justificar: nota e interruptor apagado', () => {
    const h = html([ev({ noComputable: true })])
    expect(h).toContain('una pérdida sin justificar')
    expect(h).toContain('role="switch"')
    expect(h).not.toContain('checked=""')
    expect(h).toContain('Pérdida justificada')
  })
  it('una pérdida justificada: sin nota y con el interruptor encendido', () => {
    const h = html([ev({ perdidaJustificada: true })])
    expect(h).not.toContain('no computa')
    expect(h).toContain('checked=""')
  })
  it('una venta corriente no muestra nada', () => {
    expect(html([ev({ tipo: 'SELL' })])).toBe('')
  })
})
