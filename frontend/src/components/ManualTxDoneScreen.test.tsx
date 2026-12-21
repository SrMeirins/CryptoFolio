import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { EstadoRecalculo } from '../api/portfolio'
import { ToastProvider } from './Toast'
import { ManualTxDoneScreen } from './ManualTxDoneScreen'

// Pantalla final de «Nueva operación»: los avisos de la operación guardada (#704)
// van aquí, junto a «Operación guardada», y llegan al terminar el recálculo en
// segundo plano (#713). Datos sintéticos.
const aviso = 'DUST, 1 feb 2024: la comisión supera lo cobrado en 4,50 €. La operación queda sin valor de transmisión y ese exceso aumenta su pérdida.'
const ID = '00000000-0000-4000-8000-000000000001'

function pintar(estado: EstadoRecalculo | undefined, avisos?: string[], client = new QueryClient()) {
  if (estado) client.setQueryData(['fifo-estado'], estado)
  if (avisos) client.setQueryData(['fifo-avisos', ID], { avisos })
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ToastProvider><MemoryRouter>
        <ManualTxDoneScreen isEditMode={false} preview={null} wizardResult={{ operationTypeId: 'SELL_FIAT', fields: {} }}
          txId={ID} onClose={() => {}} />
      </MemoryRouter></ToastProvider>
    </QueryClientProvider>,
  )
}

describe('ManualTxDoneScreen: recálculo y avisos de la operación guardada (#704, #713)', () => {
  it('mientras se recalcula lo dice, en una región anunciada, y aún sin avisos', () => {
    const html = pintar({ estado: 'en-curso', fase: 'fifo', done: 1, total: 4 }, [aviso])
    expect(html).toContain('Operación guardada')
    expect(html).toMatch(/aria-live="polite"[^>]*>.*Recalculando tus ganancias y pérdidas con esta operación/)
    expect(html).not.toContain('la comisión supera lo cobrado')
  })

  it('al terminar muestra el aviso de la comisión mayor que lo cobrado como texto de aviso', () => {
    const html = pintar({ estado: 'ok' }, [aviso])
    expect(html).not.toContain('Recalculando')
    expect(html).toMatch(/class="text-sm text-warning-ink">DUST, 1 feb 2024/)
  })

  it('sin avisos, ningún texto de aviso', () => {
    expect(pintar({ estado: 'ok' }, [])).not.toContain('text-warning-ink')
  })

  it('si el recálculo falla, ofrece recalcular en la propia pantalla', () => {
    const html = pintar({ estado: 'fallido' })
    expect(html).toContain('no se han podido recalcular las cifras')
    expect(html).toMatch(/<button[^>]*>(?:(?!<\/button>).)*Recalcular las cifras/)
    expect(html).not.toContain('aviso superior')
  })

  it('si el estado aún no responde, texto neutro sin indicador de avance', () => {
    const html = pintar(undefined)
    expect(html).toContain('se actualizan en segundo plano')
    expect(html).not.toContain('animate-spin')
  })

  it('si la consulta del estado falla con un «en curso» anterior, tampoco gira sin fin', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(['fifo-estado'], { estado: 'en-curso', fase: 'precios', done: 0, total: 0 })
    await client.fetchQuery({ queryKey: ['fifo-estado'], queryFn: () => Promise.reject(new Error('sin red')) }).catch(() => {})
    const html = pintar(undefined, undefined, client)
    expect(html).toContain('se actualizan en segundo plano')
    expect(html).not.toContain('animate-spin')
  })
})
