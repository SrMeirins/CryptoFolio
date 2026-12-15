import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '../../components/Toast'
import { RendimientosSinPrecioPanel } from './RendimientosSinPrecioPanel'
import type { RendimientoSinPrecio } from '../../api/portfolio'
import { formatPrice } from '../../utils/format'

// Panel de rendimientos sin precio en Importación (#707). Datos sintéticos.
const fila = (id: string, historicalPrice: number | null): RendimientoSinPrecio => ({
  id, timestamp: '2024-04-01T10:00:00Z', operation_type: 'AIRDROP', asset: 'SINT', amount: '3', wallet_name: 'Wallet A', historicalPrice,
})
const render = (filas: RendimientoSinPrecio[]) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}><ToastProvider><RendimientosSinPrecioPanel rendimientos={filas} /></ToastProvider></QueryClientProvider>,
)

describe('RendimientosSinPrecioPanel (#707)', () => {
  it('lista cada rendimiento con un campo de precio etiquetado y no habla de bloquear la importación', () => {
    const html = render([fila('a', null), fila('b', null)])
    expect(html).toMatch(/<h2[^>]*>\s*Precios pendientes: rendimientos sin precio\s*<\/h2>/)
    expect(html).toContain('2 rendimientos no tienen')
    expect(html).toContain('no hay precio de mercado de esa fecha')
    expect(html).toContain('0 también vale')
    expect(html.match(/data-rendimiento-sin-precio/g)).toHaveLength(2)
    expect(html).toContain('aria-label="Precio en euros por unidad de SINT del')
    expect(html).toContain('Airdrop')
    expect(html).not.toMatch(/desbloquear|bloquea/i)
  })

  it('sin precios indicados, el botón de guardar está desactivado', () => {
    expect(render([fila('a', null)])).toMatch(/<button[^>]*disabled=""[^>]*>.*Guardar precios/s)
  })

  it('ofrece el precio de mercado como sugerencia solo si existe', () => {
    const con = render([fila('a', 12.5)])
    expect(con).toContain(`${formatPrice(12.5)} (mercado)`)
    // Con sugerencia no se dice que no haya precio de mercado.
    expect(con).not.toContain('no hay precio de mercado')
    expect(con).toContain('se ofrece como sugerencia')
    expect(render([fila('a', null)])).not.toContain('(mercado)')
  })
})
