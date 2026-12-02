import { expect, test } from './base'

// Pago de comisión en BNB (#669): la fila del BNB entregado para pagar la
// comisión de una venta se rotula como en el detalle del Historial, con su
// nota. Eventos sintéticos servidos con page.route: no depende de los datos
// del backend. Solo lectura: se bloquea cualquier petición que no sea GET.

const ANIO = 2025
const base = {
  fecha: '2025-03-01', fechaHora: '2025-03-01T10:00:00Z', tipo: 'SELL', contrapartidaRevisar: false,
  gastosAdquisicionEur: 0, wallet: 'Exchange', txId: 'tx-venta', fechaAdquisicion: '2024-01-01', comisionCompraEur: 0,
  esConvert: false, valoracion: null, valorEntregadoEur: null, valorRecibidoEur: null, canal: 'orden',
  permutaWrapStaking: false, lostSinMotivo: false, posiblePerdidaDiferida: false,
}
const EVENTOS = [
  { ...base, eventId: 'e-xrp', activoTransmitido: 'XRP', activoRecibido: 'EUR', cantidadTransmitida: 100,
    contrapartidaClave: 'F', contrapartidaDescripcion: 'Venta por dinero de curso legal (F)', pagoComision: null,
    valorTransmisionEur: 250, gastosTransmisionEur: 6, valorAdquisicionEur: 200, gananciaPerdidaEur: 44 },
  { ...base, eventId: 'e-bnb', activoTransmitido: 'BNB', activoRecibido: null, cantidadTransmitida: 0.01,
    contrapartidaClave: 'B', contrapartidaDescripcion: 'Pago de un bien o servicio (B)', pagoComision: 'obtenido',
    valorTransmisionEur: 6, gastosTransmisionEur: 0, valorAdquisicionEur: 4, gananciaPerdidaEur: 2 },
]

test('el BNB de la comisión de una venta sale como «Pago de comisión» con su nota', async ({ page }) => {
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/fiscal/years', r => r.fulfill({ json: [ANIO] }))
  await page.route(`**/api/fiscal/${ANIO}/events`, r => r.fulfill({ json: { fiscalEvents: EVENTOS, rendimientos: [] } }))
  await page.setViewportSize({ width: 1680, height: 1050 })
  await page.goto(`/fiscal?vista=operaciones&anio=${ANIO}`)

  const tabla = page.getByRole('table', { name: `Operaciones con ganancia o pérdida patrimonial de ${ANIO}` })
  const venta = tabla.locator('tbody > tr').filter({ hasText: 'XRP por EUR' })
  const bnb = tabla.locator('tbody > tr').filter({ hasText: 'BNB en comisión' })
  await expect(venta.getByText('Venta', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(bnb.getByText('Pago de comisión', { exact: true })).toBeVisible()

  // Las cifras no cambian: la suma de las dos filas es el neto de los lotes.
  await expect(bnb).toContainText('+2,00')
  await expect(venta).toContainText('+44,00')

  await bnb.getByRole('button', { name: /^Ver los lotes de / }).click()
  await expect(tabla.getByText(/^Pago de comisión: se resta de lo obtenido\. /)).toBeVisible()
})
