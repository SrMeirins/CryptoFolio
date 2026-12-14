import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ManualTxDoneScreen } from './ManualTxDoneScreen'

// Pantalla final de «Nueva operación»: los avisos de la operación guardada (#704)
// van aquí, junto a «Operación guardada», no en un aviso flotante. Datos sintéticos.
const aviso = 'DUST, 1 feb 2024: la comisión supera lo cobrado en 4,50 €. La operación queda sin valor de transmisión y ese exceso aumenta su pérdida.'

function pintar(avisos?: string[]) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ManualTxDoneScreen isEditMode={false} preview={null} wizardResult={{ operationTypeId: 'SELL_FIAT', fields: {} }}
          fifoFallo={false} avisos={avisos} onClose={() => {}} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('ManualTxDoneScreen: avisos de la operación guardada (#704)', () => {
  it('muestra el aviso de la comisión mayor que lo cobrado como texto de aviso', () => {
    const html = pintar([aviso])
    expect(html).toContain('Operación guardada')
    expect(html).toContain('la comisión supera lo cobrado en 4,50 €')
    expect(html).toMatch(/class="text-sm text-warning-ink">DUST, 1 feb 2024/)
  })

  it('sin avisos, ningún texto de aviso', () => {
    expect(pintar()).not.toContain('text-warning-ink')
  })
})
