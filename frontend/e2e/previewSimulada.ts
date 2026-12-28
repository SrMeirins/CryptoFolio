import type { Page } from '@playwright/test'

/**
 * La vista previa del alta manual (#866): el servidor pide el precio del día a Binance y
 * CoinGecko, que en CI pueden tardar o quedarse en cola. Estos specs sirven esa vista previa con
 * `page.route`, con una respuesta coherente con la compra del escenario (10 unidades a 100 EUR),
 * para no depender del precio externo. El motor FIFO real lo cubren los tests del backend y la
 * comprobación contra Fiscal tras guardar.
 */
export const LOTE = { cantidad: 10, precioUnidad: 100 }

type Cuerpo = { operationType?: string; asset?: string; amount?: number | string; costAmount?: number | string | null }

function vacio() {
  return { gananciaPerdidaEur: 0, ingresosEur: 0, costeEur: 0, consumos: [], lotesNuevos: [], faltantes: [], errores: [] }
}

/** Respuesta de `POST /transactions/manual/preview` para una operación contra el lote del escenario. */
export function previewCoherente(c: Cuerpo, activoSinPrecio: string) {
  const cantidad = Number(c.amount ?? 0)
  const importe = Number(c.costAmount ?? 0)
  const asset = c.asset ?? ''
  const efecto = vacio() as ReturnType<typeof vacio> & Record<string, unknown>
  if (c.operationType === 'SELL_FIAT' && cantidad > 0) {
    const consumida = Math.min(cantidad, LOTE.cantidad)
    const ingresos = importe * (consumida / cantidad)
    const coste = consumida * LOTE.precioUnidad
    efecto.ingresosEur = ingresos
    efecto.costeEur = coste
    efecto.gananciaPerdidaEur = ingresos - coste
    efecto.consumos = [{ loteAbiertoEn: '2024-01-10T12:00:00.000Z', cantidad: consumida, costeEur: coste, ingresosEur: ingresos, gananciaPerdidaEur: ingresos - coste, tipoFiscal: ingresos >= coste ? 'GAIN' : 'LOSS' }]
    if (cantidad > LOTE.cantidad) efecto.faltantes = [{ asset, cantidad: cantidad - LOTE.cantidad }]
  }
  if (c.operationType === 'BUY_FIAT' && cantidad > 0) {
    efecto.lotesNuevos = [{ asset, cantidad, costeBaseEur: importe, precioUnidadEur: importe / cantidad }]
  }
  return { warnings: [], priceEur: asset === activoSinPrecio ? null : LOTE.precioUnidad, estimatedGainLoss: efecto.gananciaPerdidaEur, efecto, motivoSinEfecto: null }
}

/** Sirve la vista previa coherente; un `page.route` posterior sobre la misma URL tiene prioridad. */
export async function servirPreview(page: Page, activoSinPrecio: string): Promise<void> {
  await page.route('**/api/transactions/manual/preview', route => route.fulfill({
    json: previewCoherente(JSON.parse(route.request().postData() ?? '{}') as Cuerpo, activoSinPrecio),
  }))
}
