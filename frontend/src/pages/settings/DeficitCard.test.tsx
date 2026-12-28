import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { DEFICIT_COSTE_CERO_KEY, deficitCosteCero, mensajeCambioDeficit } from '../../utils/deficitCosteCero'
import { ToastProvider } from '../../components/Toast'
import { DeficitCard } from './DeficitCard'

// Opción prudente de las ventas con lotes insuficientes (#709).
const render = (config: Record<string, string>) => {
  const qc = new QueryClient()
  qc.setQueryData(['config'], config)
  qc.setQueryData(['fiscal-declaraciones'], [])
  return renderToStaticMarkup(<QueryClientProvider client={qc}><MemoryRouter><ToastProvider><DeficitCard /></ToastProvider></MemoryRouter></QueryClientProvider>)
}
const interruptor = (html: string) => /<input[^>]*role="switch"[^>]*>/.exec(html)![0]

describe('DeficitCard (#709)', () => {
  it('desactivada por defecto y con cualquier valor que no sea «true»', () => {
    expect(interruptor(render({}))).not.toContain('checked')
    expect(interruptor(render({ [DEFICIT_COSTE_CERO_KEY]: 'false' }))).not.toContain('checked')
    expect(deficitCosteCero(undefined)).toBe(false)
  })

  it('activada, el interruptor lo refleja y tiene etiqueta', () => {
    const html = render({ [DEFICIT_COSTE_CERO_KEY]: 'true' })
    expect(interruptor(html)).toContain('checked')
    expect(html).toContain('Computar la parte sin lote con coste 0')
    // Los intereses de margen sin lotes también computan con coste 0 (#847).
    expect(html).toContain('La opción también cubre los intereses de préstamos de margen pagados sin lotes en la wallet.')
    expect(html).not.toContain('No incluye los intereses')
    expect(html).not.toContain('no deja ganancia sin declarar')
  })

  it('el diálogo dice el sentido del cambio y los ejercicios declarados', () => {
    expect(mensajeCambioDeficit(true, [])).toMatch(/subirá\. Se recalculará el FIFO\.$/)
    expect(mensajeCambioDeficit(false, [2023, 2024])).toContain('bajará')
    expect(mensajeCambioDeficit(false, [2023, 2024])).toContain('declarados los ejercicios 2023, 2024')
  })
})
