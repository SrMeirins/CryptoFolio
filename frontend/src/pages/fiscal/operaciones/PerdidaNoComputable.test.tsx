import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastContext, type ToastContextValue } from '../../../components/toastContext'
import { agruparOperaciones } from '../../../utils/operacionesTabla'
import type { FiscalEvent } from '../types'
import { PerdidaNoComputable } from './PerdidaNoComputable'
import { importeNoComputable, textoNoComputable } from './textoNoComputable'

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

describe('PerdidaNoComputable', () => {
  it('una donación con pérdida: nota con el importe y sin interruptor', () => {
    const [op] = agruparOperaciones([ev({ tipo: 'GIFT_SENT', gananciaPerdidaEur: -40, noComputable: true }), ev({ tipo: 'GIFT_SENT', eventId: 'e2', gananciaPerdidaEur: 10 })])
    expect(importeNoComputable(op)).toBe(-40)
    expect(textoNoComputable(op)).toMatch(/^Pérdida no computable de -40,00\s€: es una donación \(art\. 33\.5 LIRPF\)/)
    expect(html([ev({ tipo: 'GIFT_SENT', noComputable: true })])).not.toContain('role="switch"')
  })
  it('una pérdida sin justificar: nota e interruptor apagado', () => {
    const h = html([ev({ noComputable: true })])
    expect(h).toContain('no está justificada')
    expect(h).toContain('role="switch"')
    expect(h).not.toContain('checked=""')
    expect(h).toContain('Pérdida justificada')
  })
  it('una pérdida justificada: sin nota y con el interruptor encendido', () => {
    const h = html([ev({ perdidaJustificada: true })])
    expect(h).not.toContain('Pérdida no computable')
    expect(h).toContain('checked=""')
  })
  it('una venta corriente no muestra nada', () => {
    expect(html([ev({ tipo: 'SELL' })])).toBe('')
  })
})
