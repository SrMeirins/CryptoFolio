import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { Transaction } from '../../api/portfolio'
import { makeTx } from '../../test/fixtures/transaction'
import { TxRow } from './TxRow'

// Render estático (sin DOM ni efectos) de una fila del Historial (#346).
const tx = makeTx

function render(t: Transaction, currency: 'EUR' | 'USD' = 'EUR', selected = false, walletId?: string, extra: Partial<Parameters<typeof TxRow>[0]> = {}): string {
  const client = new QueryClient()
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <table><tbody>
        <TxRow tx={t} currency={currency} onDelete={() => {}} onEdit={() => {}} onOpen={() => {}} onPrefetch={() => {}}
          isDeleting={false} searchTerm="" selected={selected} walletId={walletId} {...extra} />
      </tbody></table>
    </QueryClientProvider>,
  )
}

describe('TxRow (#346)', () => {
  it('la fila enfocada con teclado muestra un anillo, no un contorno anulado (#715)', () => {
    const html = render(tx({}), 'EUR', false, undefined, { rowIndex: 0, tabbable: true })
    expect(html).toContain('focus-visible:ring-2')
    expect(html).toContain('focus-visible:ring-inset')
    expect(html).not.toContain('focus-visible:outline-2')
  })

  it('con un recálculo en curso el botón de borrar está desactivado; editar sigue activo (#713)', () => {
    const boton = (html: string, nombre: string) => html.match(new RegExp(`<button[^>]*aria-label="${nombre}"[^>]*>`))?.[0] ?? ''
    const manual = tx({ manually_added: true })
    expect(boton(render(manual, 'EUR', false, undefined, { recalculando: true }), 'Eliminar transacción')).toMatch(/ disabled=""/)
    expect(boton(render(manual, 'EUR', false, undefined, { recalculando: true }), 'Editar transacción')).not.toMatch(/ disabled=""/)
    expect(boton(render(manual), 'Eliminar transacción')).not.toMatch(/ disabled=""/)
  })

  it('un valor estimado lleva «≈» y el motivo como texto accesible', () => {
    const html = render(tx({}))
    expect(html).toContain('≈ ')
    expect(html).toContain('5,00')
    expect(html).toMatch(/sr-only[^>]*> \(Estimado con el precio de cierre diario/)
  })

  it('sin precio muestra «—» con el motivo, sin inventar un importe', () => {
    const html = render(tx({ value_eur: null, value_source: 'sin_precio' }))
    expect(html).toContain('Sin precio disponible para esta fecha')
    expect(html).not.toContain('€')
  })

  it('un valor del FIFO se muestra sin marca de estimación', () => {
    const html = render(tx({ operation_type: 'SELL', value_eur: 28, value_source: 'fifo' }))
    expect(html).not.toContain('≈')
    expect(html).toContain('28,00')
  })

  it('los retiros llevan signo «−»', () => {
    expect(render(tx({}))).toContain('−10')
  })

  it('una nota con HTML se pinta como texto literal', () => {
    const html = render(tx({ notes: '<img src=x onerror=alert(1)>' }))
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('<img src=x')
  })
})

describe('TxRow — accesibilidad (#351)', () => {
  it('el botón «Ver detalle» anuncia que abre un diálogo (#373)', () => {
    const html = render(tx({}))
    const boton = html.match(/<button[^>]*aria-label="Ver detalle"[^>]*>/)![0]
    expect(boton).toContain('aria-haspopup="dialog"')
    expect(boton).not.toContain('aria-expanded')
  })

  it('la fila con el detalle abierto se marca con aria-current (#373)', () => {
    expect(render(tx({}), 'EUR', true)).toContain('aria-current="true"')
    expect(render(tx({}))).not.toContain('aria-current')
  })

  it('la insignia «M» tiene nombre accesible', () => {
    const html = render(tx({ manually_added: true }))
    expect(html).toContain('<span class="sr-only">Añadida manualmente</span>')
  })

  it('las acciones se muestran con foco dentro de la fila y en pantallas táctiles', () => {
    const html = render(tx({ manually_added: true }))
    expect(html).toContain('group-focus-within:opacity-100')
    expect(html).toContain('[@media(hover:none)]:opacity-100')
  })
})

describe('TxRow — comisiones agrupadas (#371)', () => {
  const fees = [
    { id: 'f1', asset: 'BNB', amount: '0.01', value_eur: 3, value_source: 'fifo' as const },
    { id: 'f2', asset: 'EUR', amount: '0.5', value_eur: 0.5, value_source: 'coste' as const },
  ]

  it('la columna Fee muestra el total y «+N comisiones»', () => {
    const html = render(tx({ operation_type: 'SELL', value_source: 'fifo', grouped_fees: fees }))
    expect(html).toContain('3,50')
    expect(html).toContain('+2 comisiones')
  })
})

describe('TxRow — importadas editadas (#378)', () => {
  it('la insignia «E» tiene nombre accesible y solo aparece si está editada', () => {
    expect(render(tx({ original_import: { operation_type: 'WITHDRAW', timestamp: '2026-01-15T10:30:00Z', asset: 'XRP', amount: 9, amount_net: 9,
      cost_asset: null, cost_amount: null, price_per_unit: null, fee_asset: null, fee_amount: null,
      wallet_id: '00000000-0000-0000-0000-000000000002', destination_wallet_id: null, destination_pending: false } })))
      .toContain('<span class="sr-only">Importada y editada a mano</span>')
    expect(render(tx({}))).not.toContain('editada a mano')
  })
})

describe('TxRow — saldo corrido (#380)', () => {
  const conSaldo = (value: { balance: number; missing: number | null } | undefined) => renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}><table><tbody>
      <TxRow tx={tx({})} currency="EUR" onDelete={() => {}} onEdit={() => {}} onOpen={() => {}} onPrefetch={() => {}}
        isDeleting={false} searchTerm="" balance={{ asset: 'XRP', value }} />
    </tbody></table></QueryClientProvider>,
  )

  it('muestra el saldo tras la operación', () => {
    expect(conSaldo({ balance: 40, missing: null })).toContain('40 XRP')
  })

  it('un hueco se marca con icono y texto, también para lectores de pantalla', () => {
    const html = conSaldo({ balance: 0, missing: 62 })
    expect(html).toContain('hueco')
    expect(html).toContain('Faltaban 62 XRP: posible importación incompleta')
  })

  it('sin dato, «—» con texto accesible; sin activo filtrado, no hay celda', () => {
    expect(conSaldo(undefined)).toContain('<span class="sr-only">Sin saldo</span>')
    expect(render(tx({}))).not.toContain('Sin saldo')
  })
})

// Operaciones entre wallets propias (#395): origen y destino siempre, y el
// sentido respecto a la wallet filtrada.
describe('TxRow, wallets de origen y destino (#395)', () => {
  const COLD = '00000000-0000-0000-0000-000000000009'
  const retiro = tx({ destination_wallet_id: COLD, destination_wallet_name: 'Fría', destination_wallet_color: '#123456' })

  it('un retiro a una wallet propia muestra origen y destino, sin sentido si no se filtra', () => {
    const html = render(retiro)
    expect(html).toContain('Exchange')
    expect(html).toContain('Fría')
    expect(html).toContain('hacia')
    expect(html).not.toContain('Entrada')
    expect(html).not.toContain('Salida')
  })

  it('filtrando por la de destino es una entrada con +', () => {
    const html = render(retiro, 'EUR', false, COLD)
    expect(html).toContain('Entrada')
    expect(html).toMatch(/text-positive[^>]*>\+10/)
  })

  it('filtrando por la de origen es una salida', () => {
    expect(render(retiro, 'EUR', false, retiro.wallet_id)).toContain('Salida')
  })

  it('la comisión de una entrada se marca como pagada en origen', () => {
    const conFee = tx({ ...retiro, fee_asset: 'XRP', fee_amount: '0.1' })
    expect(render(conFee, 'EUR', false, COLD)).toContain('pagada en origen')
    expect(render(conFee, 'EUR', false, conFee.wallet_id)).not.toContain('pagada en origen')
  })
})

describe('TxRow, tabla legible (#554)', () => {
  it('bajo la cabecera de su día solo muestra la hora, sin la fecha', () => {
    const con = render(tx({}), 'EUR', false, undefined, { mostrarFecha: true })
    const sin = render(tx({}), 'EUR', false, undefined, { mostrarFecha: false })
    expect(con).toContain('ene')
    expect(sin).not.toContain('ene')
  })

  it('una compra con contrapartida muestra el par «AAA por EUR»', () => {
    expect(render(tx({ operation_type: 'BUY', asset: 'BTC', cost_asset: 'EUR' }))).toContain('BTC por EUR')
  })

  it('las columnas ocultas no se pintan', () => {
    const html = render(tx({}), 'EUR', false, undefined, { columnas: ['valor'] })
    expect(html.match(/<td/g)?.length).toBe(5)
    expect(html).not.toContain('−10')
  })

  it('la cantidad va a la derecha', () => {
    expect(render(tx({}))).toMatch(/<td[^>]*text-right[^>]*><span[^>]*>−10/)
  })
})

describe('TxRow, texto secundario de la wallet (#554)', () => {
  it('si coincide con el nombre de la wallet (sin mayúsculas ni espacios) no se repite', () => {
    const html = render(tx({ wallet_name: 'Exchange Uno', account: ' exchange  UNO ' }))
    expect(html.match(/Exchange Uno/g)).toHaveLength(1)
    expect(html).not.toContain('exchange  UNO')
  })

  it('si es distinto se muestra, alineado con el texto de la etiqueta (px-2)', () => {
    const html = render(tx({ wallet_name: 'Exchange Uno', account: 'Spot' }))
    expect(html).toMatch(/<div class="text-xs text-fg-subtle mt-0\.5 px-2">Spot<\/div>/)
  })
})

describe('marca de traspaso en la fila (#693)', () => {
  it('la llegada y la salida emparejadas lo indican', () => {
    expect(render(tx({ operation_type: 'DEPOSIT_CRYPTO', traspaso_salida_id: 's1', traspaso_origen_wallet_name: 'Wallet A' }))).toContain('Llega de Wallet A')
    expect(render(tx({ operation_type: 'WITHDRAW', traspaso_llegada_id: 'd1', destination_wallet_name: 'Wallet B' }))).toContain('Llega a Wallet B')
  })
  it('un depósito suelto no lleva marca', () => {
    expect(render(tx({ operation_type: 'DEPOSIT_CRYPTO' }))).not.toContain('Llega')
  })
})
