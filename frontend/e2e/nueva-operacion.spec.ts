import { expect, test, type APIRequestContext, type Locator, type Page } from './base'

// «Nueva operación» (#551): botón y atajo N, buscador de tipos, resumen en vivo
// con el efecto fiscal, saldo con «Máx.» y que lo estimado coincida con Fiscal
// tras guardar. Crea sus propios datos por API (una wallet y una compra de un
// activo inventado) y los borra al terminar: no depende del volumen del backend.

const ACTIVO = 'E2ENUEVAOP'
const ANIO = 2024

async function crearEscenario(request: APIRequestContext) {
  const wallet = await request.post('/api/wallets', { data: { name: 'E2E nueva operación', type: 'hardware' } })
  expect(wallet.ok()).toBe(true)
  const walletId = (await wallet.json() as { id: string }).id
  const compra = await request.post('/api/transactions/manual', {
    data: { operationType: 'BUY_FIAT', asset: ACTIVO, amount: 10, costAsset: 'EUR', costAmount: 1000, pricePerUnit: 100, wallet_id: walletId, timestamp: `${ANIO}-01-10T12:00:00.000Z` },
  })
  expect(compra.ok()).toBe(true)
  return walletId
}

/** Pulsa N cuando la barra ya está montada: antes de eso el atajo aún no está registrado. */
async function pulsarN(page: Page) {
  await expect(page.getByRole('button', { name: 'Nueva operación' }).first()).toBeVisible()
  await page.keyboard.press('n')
}

/** Abre el selector de activo, busca y elige la opción por su símbolo. */
async function elegirActivo(dialog: Locator, etiqueta: RegExp, simbolo: string) {
  const combo = dialog.getByRole('combobox', { name: etiqueta })
  await combo.click()
  await combo.fill(simbolo.slice(0, 4))
  await dialog.getByRole('option', { name: new RegExp(`^${simbolo}`) }).click()
}

async function limpiar(request: APIRequestContext, walletId: string) {
  const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
  const filas = ((await lista.json()) as { transactions: { id: string }[] }).transactions
  for (const f of filas) await request.delete(`/api/transactions/${f.id}`)
  await request.delete(`/api/wallets/${walletId}`)
}

test('el botón de la barra y la tecla N abren «Nueva operación»', async ({ page }) => {
  await page.goto('/portfolio')
  await page.getByRole('button', { name: 'Nueva operación' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Nueva operación' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  await page.getByRole('heading', { level: 1 }).first().click()
  await pulsarN(page)
  await expect(dialog.getByRole('heading', { name: 'Nueva operación' })).toBeVisible()
})

test('paso 1: el buscador y los grupos filtran los tipos', async ({ page }) => {
  await page.goto('/portfolio')
  await pulsarN(page)
  const dialog = page.getByRole('dialog')
  const buscador = dialog.getByLabel('Buscar tipo de operación')
  await expect(buscador).toBeFocused()

  await buscador.fill('perdida')
  await expect(dialog.getByRole('button', { name: /^Pérdida/ })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^Airdrop/ })).toHaveCount(0)

  await buscador.fill('zzzz')
  await expect(dialog.getByText(/Ningún tipo coincide/)).toBeVisible()

  await buscador.fill('')
  await dialog.getByRole('button', { name: 'Ventas', exact: true }).click()
  await expect(dialog.getByRole('button', { name: /^Venta a EUR/ })).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^Compra con EUR/ })).toHaveCount(0)

  // La compra pagada con cripto lleva el nombre fiscal unificado (#488).
  await dialog.getByRole('button', { name: 'Compras', exact: true }).click()
  await expect(dialog.getByRole('button', { name: /^Compra con criptoactivo/ })).toContainText('Permuta')
})

test('crear una venta: el efecto estimado coincide con el que da Fiscal tras guardar', async ({ page, request }) => {
  const walletId = await crearEscenario(request)
  try {
    await page.goto('/history')
    await pulsarN(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Buscar tipo de operación').fill('venta a eur')
    await page.keyboard.press('Enter')

    await dialog.getByLabel(/^Fecha y hora/).fill(`${ANIO}-06-10T12:00`)
    // La wallet va primero en las salidas: el selector solo ofrece activos con saldo en ella.
    await dialog.getByRole('button', { name: /^Wallet/ }).click()
    await dialog.getByRole('button', { name: /E2E nueva operación hardware/ }).click()
    await elegirActivo(dialog, /^Activo vendido/, ACTIVO)

    // Saldo de la wallet con «Máx.».
    await expect(dialog.getByText(/Saldo: /)).toContainText('10')
    await dialog.getByRole('button', { name: /Usar todo el saldo/ }).click()
    await expect(dialog.getByLabel(/^Cantidad vendida/)).toHaveValue('10')
    await dialog.getByLabel(/^Cantidad vendida/).fill('4')
    await dialog.getByLabel(/^EUR recibidos/).fill('800')

    // Resumen en vivo: 4 de 10 vendidas por 800 sobre un coste de 400 dan +400.
    const efecto = dialog.getByTestId('efecto-fiscal')
    await expect(efecto).toContainText('400,00', { timeout: 15_000 })
    // El saldo restante y la ayuda fiscal están en el detalle plegado.
    await dialog.getByRole('button', { name: 'Ver detalle y ayuda fiscal' }).click()
    await expect(dialog.getByRole('complementary', { name: 'Resumen en vivo' }).getByText(/Saldo de E2ENUEVAOP tras la operación/)).toBeVisible()

    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    await expect(dialog.getByRole('button', { name: /Cerrar|Listo|Hecho/ }).first()).toBeVisible({ timeout: 30_000 })
    await page.keyboard.press('Escape')

    await page.setViewportSize({ width: 1680, height: 1050 })
    await page.goto(`/fiscal?vista=operaciones&anio=${ANIO}`)
    const tabla = page.getByRole('table', { name: `Operaciones con ganancia o pérdida patrimonial de ${ANIO}` })
    const fila = tabla.locator('tbody > tr').filter({ hasText: ACTIVO })
    await expect(fila).toContainText('+400,00', { timeout: 20_000 })
  } finally {
    await limpiar(request, walletId)
  }
})

test('el servidor rechaza una cantidad no positiva y un activo que no existe', async ({ request }) => {
  const sinActivo = await request.post('/api/transactions/manual', {
    data: { operationType: 'SELL_FIAT', asset: 'NOEXISTE9', amount: 1, costAsset: 'EUR', costAmount: 1, wallet_id: '00000000-0000-4000-8000-000000000000', timestamp: '2024-01-01T00:00:00.000Z' },
  })
  expect(sinActivo.status()).toBe(400)
  const negativa = await request.post('/api/transactions/manual', {
    data: { operationType: 'BUY_FIAT', asset: 'BTC', amount: -1, costAsset: 'EUR', costAmount: 1, wallet_id: '00000000-0000-4000-8000-000000000000', timestamp: '2024-01-01T00:00:00.000Z' },
  })
  expect(negativa.status()).toBe(400)
})

test('selector de activo: busca en local, no consulta por tecla y admite «Otro activo» validado', async ({ page }) => {
  const consultas: string[] = []
  page.on('request', r => { if (/\/prices\/historical|\/saldos-wallet/.test(r.url())) consultas.push(r.url()) })
  await page.goto('/portfolio')
  await pulsarN(page)
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Buscar tipo de operación').fill('compra con eur')
  await page.keyboard.press('Enter')
  const combo = dialog.getByRole('combobox', { name: /^Activo comprado/ })
  await expect(dialog.getByText('Sin precio: se calculará al guardar')).toBeVisible()
  await expect.poll(() => consultas.filter(c => c.includes('saldos-wallet')).length).toBe(1)

  // Escribir busca en la lista local: ninguna consulta de precio ni de saldo por tecla.
  await combo.click()
  await combo.pressSequentially('bitc', { delay: 60 })
  await expect(dialog.getByRole('option', { name: /^BTC/ })).toBeVisible()
  expect(consultas.filter(c => c.includes('prices/historical'))).toEqual([])

  // «Otro activo»: aviso, símbolo validado al usarlo, y solo entonces se elige.
  await combo.fill('')
  await dialog.getByRole('option', { name: 'Otro activo' }).click()
  await expect(dialog.getByText(/no se guardará nada hasta que confirmes/)).toBeVisible()
  await dialog.getByLabel('Símbolo del activo').fill('no es valido')
  await dialog.getByRole('button', { name: 'Usar este símbolo' }).click()
  await expect(dialog.getByRole('alert')).toContainText('letras y cifras')
  await dialog.getByLabel('Símbolo del activo').fill('qzx9')
  await dialog.getByRole('button', { name: 'Usar este símbolo' }).click()
  await expect(combo).toHaveValue('QZX9')
})

test('precio por unidad: sin 0 de ejemplo, con estado explícito y se limpia al cambiar de activo', async ({ page }) => {
  await page.goto('/portfolio')
  await pulsarN(page)
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Buscar tipo de operación').fill('compra con eur')
  await page.keyboard.press('Enter')
  const precio = dialog.getByLabel(/^Precio por unidad en EUR/)
  await expect(precio).toHaveAttribute('placeholder', '')
  await expect(precio).toHaveValue('')

  await elegirActivo(dialog, /^Activo comprado/, 'BTC')
  await expect(dialog.getByText(/Obtenido: .*precio del día|No disponible, introdúcelo/)).toBeVisible({ timeout: 20_000 })

  await precio.fill('123')
  await expect(dialog.getByText('Introducido a mano')).toBeVisible()
  await elegirActivo(dialog, /^Activo comprado/, 'ETH')
  await expect(precio).toHaveValue('')
})

test('la pantalla no salta: el formulario no se mueve al aparecer saldo, precio ni resumen', async ({ page, request }) => {
  const walletId = await crearEscenario(request)
  try {
    await page.goto('/portfolio')
    await pulsarN(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Buscar tipo de operación').fill('venta a eur')
    await page.keyboard.press('Enter')
    const notas = dialog.getByLabel(/^Precio por unidad en EUR/)
    await expect(notas).toBeVisible()
    // Distancia entre dos campos: no depende de cuánto se haya desplazado el diálogo.
    const fecha = dialog.getByRole('heading', { name: 'Dónde' })
    const distancia = async () => (await notas.boundingBox())!.y - (await fecha.boundingBox())!.y
    const antes = await distancia()
    await dialog.getByRole('button', { name: /^Wallet/ }).click()
    await dialog.getByRole('button', { name: /E2E nueva operación hardware/ }).click()
    await elegirActivo(dialog, /^Activo vendido/, ACTIVO)
    await dialog.getByLabel(/^Cantidad vendida/).fill('4')
    await dialog.getByLabel(/^EUR recibidos/).fill('800')
    await expect(dialog.getByTestId('efecto-fiscal')).toContainText('400,00', { timeout: 15_000 })
    expect(await distancia()).toBe(antes)
  } finally {
    await limpiar(request, walletId)
  }
})

test('el hash de la transacción se guarda', async ({ page, request }) => {
  const walletId = await crearEscenario(request)
  const hash = `e2e-hash-${Date.now()}`
  try {
    await page.goto('/portfolio')
    await pulsarN(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Buscar tipo de operación').fill('airdrop')
    await page.keyboard.press('Enter')
    await elegirActivo(dialog, /^Token recibido/, ACTIVO)
    await dialog.getByLabel(/^Cantidad recibida/).fill('1')
    await dialog.getByRole('button', { name: /^Wallet de recepción/ }).click()
    await dialog.getByRole('button', { name: /E2E nueva operación hardware/ }).click()
    await dialog.getByRole('button', { name: /^Más datos/ }).click()
    await dialog.getByLabel(/^Hash de transacción/).fill('hash con espacios')
    await expect(dialog.getByRole('button', { name: 'Revisar y guardar' })).toBeDisabled()
    await dialog.getByLabel(/^Hash de transacción/).fill(hash)
    await dialog.getByLabel(/^Precio por unidad en EUR/).fill('5')
    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    await expect(dialog.getByRole('button', { name: /Cerrar/ }).first()).toBeVisible({ timeout: 30_000 })
    const lista = await (await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)).json() as { transactions: { operation_type: string; tx_hash: string | null }[] }
    expect(lista.transactions.find(t => t.operation_type === 'AIRDROP')?.tx_hash).toBe(hash)
  } finally {
    await limpiar(request, walletId)
  }
})
