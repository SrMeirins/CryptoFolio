import { expect, test } from './base'

// Rótulo de la comisión de un traspaso interno (#717): la fila sale como
// «Comisión» y no con el código interno. Evento sintético servido con
// page.route: no depende de los datos del backend. Solo lectura.

const ANIO = 2025
const EVENTO = {
  eventId: 'e-traspaso', fecha: '2025-03-01', fechaHora: '2025-03-01T10:00:00Z', tipo: 'TRANSFER_INTERNAL',
  contrapartidaRevisar: false, gastosAdquisicionEur: 0, wallet: 'Exchange', txId: 'tx-traspaso',
  fechaAdquisicion: '2024-01-01', comisionCompraEur: 0, esConvert: false, valoracion: null,
  valorEntregadoEur: null, valorRecibidoEur: null, canal: 'orden', permutaWrapStaking: false,
  lostSinMotivo: false, posiblePerdidaDiferida: false, activoTransmitido: 'XRP', activoRecibido: null,
  cantidadTransmitida: 0.5, contrapartidaClave: 'B', contrapartidaDescripcion: 'Pago de un bien o servicio (B)',
  pagoComision: null, valorTransmisionEur: 1, gastosTransmisionEur: 0, valorAdquisicionEur: 0.8, gananciaPerdidaEur: 0.2,
}

test('la comisión de un traspaso interno sale como «Comisión»', async ({ page }) => {
  await page.route('**/api/**', r => (r.request().method() === 'GET' ? r.continue() : r.abort()))
  await page.route('**/api/fiscal/years', r => r.fulfill({ json: [ANIO] }))
  await page.route(`**/api/fiscal/${ANIO}/events`, r => r.fulfill({ json: { fiscalEvents: [EVENTO], rendimientos: [] } }))
  await page.setViewportSize({ width: 1680, height: 1050 })
  await page.goto(`/fiscal?vista=operaciones&anio=${ANIO}`)

  const tabla = page.getByRole('table', { name: `Operaciones con ganancia o pérdida patrimonial de ${ANIO}` })
  const fila = tabla.locator('tbody > tr').first()
  await expect(fila.getByText('Comisión', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(tabla).not.toContainText('TRANSFER_INTERNAL')
})
