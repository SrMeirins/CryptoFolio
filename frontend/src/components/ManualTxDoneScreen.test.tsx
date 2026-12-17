import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { EstadoRecalculo } from '../api/portfolio'
import { ManualTxDoneScreen } from './ManualTxDoneScreen'

// Pantalla final de «Nueva operación»: los avisos de la operación guardada (#704)
// van aquí, junto a «Operación guardada», y llegan al terminar el recálculo en
// segundo plano (#713). Datos sintéticos.
const aviso = 'DUST, 1 feb 2024: la comisión supera lo cobrado en 4,50 €. La operación queda sin valor de transmisión y ese exceso aumenta su pérdida.'
const ID = '00000000-0000-4000-8000-000000000001'

function pintar(estado: EstadoRecalculo, avisos?: string[]) {
  const client = new QueryClient()
  client.setQueryData(['fifo-estado'], estado)
  if (avisos) client.setQueryData(['fifo-avisos', ID], { avisos })
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ManualTxDoneScreen isEditMode={false} preview={null} wizardResult={{ operationTypeId: 'SELL_FIAT', fields: {} }}
          txId={ID} onClose={() => {}} />
      </MemoryRouter>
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

  it('si el recálculo falla, remite al aviso superior para recalcular', () => {
    expect(pintar({ estado: 'fallido' })).toContain('Pulsa «Recalcular las cifras» en el aviso superior')
  })
})
