import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { TransactionDetail } from '../../../api/portfolio'
import { ToastContext, type ToastContextValue } from '../../../components/toastContext'
import { accionAviso, rutaAviso } from '../../../constants/notifications'
import { makeTx } from '../../../test/fixtures/transaction'
import { DetailBody } from './DetailBody'
import { explainOperation } from './explainOperation'
import { activeChips } from '../filterChips'
import { quitarDelPanel, secondaryFilterCount } from '../toolbarLogic'
import { EMPTY_FILTERS, hasActiveFilters, parseHistoryUrl, toApiParams, toHistoryUrl } from '../urlState'
import { DEFAULT_SORT } from '../sorting'
import { stateFromView } from '../savedViewsLogic'

// Retiros pendientes de destino (#724): filtro, aviso de la campana y panel. Datos sintéticos.
const toast = { addToast: () => {}, success: () => {}, error: () => {}, warning: () => {}, info: () => {}, fail: () => {} } satisfies ToastContextValue

function detail(tx: Partial<ReturnType<typeof makeTx>>): TransactionDetail {
  return {
    transaction: makeTx(tx),
    fifo: { consumed: [], totals: { cost_eur: 0, proceeds_eur: 0, gain_loss_eur: 0 }, opened: [] },
    origin: { import: null, source_rows: 0, original_rows: null },
    onchain: { tx_hash: null, address: null, network: null, tx_url: null, address_url: null },
    fiscal_years: [], fiscal: [], lots: [],
  }
}
const render = (d: TransactionDetail) => renderToStaticMarkup(
  <QueryClientProvider client={new QueryClient()}>
    <ToastContext.Provider value={toast}><MemoryRouter><DetailBody data={d} currency="EUR" onOpen={() => {}} /></MemoryRouter></ToastContext.Provider>
  </QueryClientProvider>,
)

describe('panel de un retiro pendiente de destino', () => {
  it('lo indica y ofrece «Asignar destino» sin salir del panel', () => {
    const html = render(detail({ operation_type: 'WITHDRAW', destination_pending: true }))
    expect(html).toContain('Pendiente de destino')
    expect(html).toContain('Asignar destino')
    expect(html).toContain('Destino del retiro')
    const ayuda = /aria-describedby="([^"]+)"/.exec(html)?.[1]
    expect(ayuda).toBeTruthy()
    expect(html).toMatch(new RegExp(`id="${ayuda}"[^>]*>Elige la wallet a la que fue`))
  })

  it('un retiro con destino, o una operación que no es retiro, no lo muestran', () => {
    expect(render(detail({ operation_type: 'WITHDRAW', destination_pending: false }))).not.toContain('Pendiente de destino')
    expect(render(detail({ operation_type: 'BUY', destination_pending: true }))).not.toContain('Pendiente de destino')
  })

  it('la frase de la cabecera no lo da por resuelto', () => {
    const frase = explainOperation(makeTx({ operation_type: 'WITHDRAW', destination_pending: true }))
    expect(frase).toContain('Aún no has indicado a qué wallet fue')
    expect(frase).not.toContain('no está registrada como tuya')
  })
})

describe('filtro «Destino pendiente» del Historial', () => {
  const f = { ...EMPTY_FILTERS, destinoPendiente: true }

  it('va en la URL como pendientes=1 y a la API como destination_pending=true', () => {
    const url = toHistoryUrl({ filters: f, sort: DEFAULT_SORT, page: 1 })
    expect(url.get('pendientes')).toBe('1')
    expect(parseHistoryUrl(url).filters.destinoPendiente).toBe(true)
    expect(toApiParams(f, DEFAULT_SORT, 0, 50, 'EUR').destination_pending).toBe('true')
    expect(hasActiveFilters(f)).toBe(true)
  })

  it('un valor distinto de 1 no lo activa', () => {
    expect(parseHistoryUrl(new URLSearchParams('pendientes=si')).filters.destinoPendiente).toBe(false)
    expect(toApiParams(EMPTY_FILTERS, DEFAULT_SORT, 0, 50, 'EUR').destination_pending).toBeUndefined()
  })

  it('tiene su chip, cuenta en el panel, se quita con él y funciona en vistas guardadas', () => {
    const names = { wallet: () => undefined, importFile: () => undefined, currencySymbol: '€' }
    expect(activeChips(f, names)[0]).toMatchObject({ id: 'pendientes', label: 'Destino pendiente', clear: { destinoPendiente: false } })
    expect(secondaryFilterCount(f)).toBe(1)
    expect(quitarDelPanel(f).destinoPendiente).toBe(false)
    expect(stateFromView({ destination_pending: 'true' }).filters.destinoPendiente).toBe(true)
  })
})

describe('aviso de retiros sin destino en la campana', () => {
  it('lleva al Historial filtrado y dice qué abre', () => {
    expect(rutaAviso('pending-withdrawals')).toBe('/history?pendientes=1')
    expect(accionAviso('pending-withdrawals')).toBe('Ver los retiros pendientes')
  })
})
