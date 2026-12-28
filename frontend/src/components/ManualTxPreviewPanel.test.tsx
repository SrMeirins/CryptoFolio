import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ManualTxPreview } from '../api/portfolio'
import type { WizardResult } from './OperationWizard'
import { ManualTxPreviewPanel } from './ManualTxPreviewPanel'
import { MOTIVO_SIMULACION_TARDA, SIMULACION_TARDIA } from './nuevaOperacion/useSimulacion'

// Vista previa de «Nueva operación»: la parte sin lote (#709). Datos sintéticos.
it('la parte sin lote sale como «Sin lote», no como una compra con fecha', () => {
  const consumo = { cantidad: 1, costeEur: 50, ingresosEur: 100, gananciaPerdidaEur: 50, tipoFiscal: 'GAIN' }
  const preview = {
    warnings: [], priceEur: null,
    efecto: {
      gananciaPerdidaEur: 250, ingresosEur: 300, costeEur: 50, lotesNuevos: [], faltantes: [], errores: [],
      consumos: [
        { ...consumo, loteAbiertoEn: '2024-01-02T10:00:00.000Z', sinLote: false },
        { ...consumo, loteAbiertoEn: '2024-06-03T10:00:00.000Z', sinLote: true, cantidad: 2, costeEur: 0, gananciaPerdidaEur: 200 },
      ],
    },
  } as unknown as ManualTxPreview
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ManualTxPreviewPanel preview={preview} wizardResult={{ fields: { asset: 'AAA' } } as unknown as WizardResult} />
    </QueryClientProvider>,
  )
  expect(html).toContain('2/1/2024')
  expect(html).toContain('Sin lote')
  expect(html).not.toContain('3/6/2024')
})

it('si la simulación tardó, el panel lo dice y no habla de un precio que falte (#866)', () => {
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ManualTxPreviewPanel preview={SIMULACION_TARDIA} wizardResult={{ fields: { asset: 'AAA' } } as unknown as WizardResult} />
    </QueryClientProvider>,
  )
  expect(html).toContain(MOTIVO_SIMULACION_TARDA)
  expect(html).not.toContain('ahora no se pudo calcular')
})
