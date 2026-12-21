import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { OperationType } from '../../api/portfolio'
import { FieldsStep } from './FieldsStep'

// «Pérdida justificada» con «Aplicar a todas» (#708): solo queda en la primera fila. Datos sintéticos.
const LOST: OperationType = {
  id: 'LOST', category: 'DISPOSITION', label: 'Pérdida / Robo', description: '', helper: '', fiscalHelper: '', fiscalTreatment: 'CAPITAL_GAIN_LOSS',
  fifoEffect: 'CLOSE_LOT', fields: [], badge: '', badgeColor: 'gray',
}
const html = (justificada: boolean, todas: boolean) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter>
      <FieldsStep tipo={LOST} valores={{ asset: 'LUNC', perdida_justificada: justificada }} onChange={() => {}} preview={null} calculando={false}
        saldo={null} estadoPrecio={{ estado: 'nada' } as never} salidaConSaldo={false} conocidos={[]} saldos={[]} devuelto={null} errores={[]}
        aplicarATodas={{ etiqueta: 'Aplicar a todas', filas: 3, valor: todas, onChange: () => {} }} onAhora={() => {}} />
    </MemoryRouter>
  </QueryClientProvider>)

describe('FieldsStep: aplicar a todas una pérdida justificada', () => {
  const aviso = 'solo se aplica a la primera fila'
  it('avisa solo con las dos casillas marcadas', () => {
    expect(html(true, true)).toContain(aviso)
    expect(html(true, false)).not.toContain(aviso)
    expect(html(false, true)).not.toContain(aviso)
  })
})
