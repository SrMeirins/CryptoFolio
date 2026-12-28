import { expect, test, type APIRequestContext, type Locator, type Page } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// «Nueva operación» (#551): botón y atajo N, buscador de tipos, resumen en vivo
// con el efecto fiscal, saldo con «Máx.» y que lo estimado coincida con Fiscal
// tras guardar. Crea sus propios datos por API (una wallet y una compra de un
// activo inventado) y los borra al terminar: no depende del volumen del backend.

const ACTIVO = 'E2ENUEVAOP'
const ANIO = 2024

/** Wallets que crean los tests de este spec: si una ejecución anterior quedó a medias, se limpian antes. */
const WALLETS_DEL_SPEC = ['E2E nueva operación', 'E2E destino traspaso', 'E2E rechazo fecha', 'E2E catálogo', 'E2E error guardado']

/** Borra, en una pasada, las operaciones y después las wallets residuales (con operaciones, borrarlas da 409). */
async function limpiarResiduos(request: APIRequestContext) {
  const wallets = ((await (await request.get('/api/wallets')).json()) as { id: string; name: string }[]).filter(w => WALLETS_DEL_SPEC.includes(w.name))
  if (wallets.length === 0) return
  for (const w of wallets) {
    const propias = await (await request.get(`/api/transactions?wallet_id=${w.id}&limit=200`)).json() as { transactions: { id: string; wallet_id: string }[] }
    for (const t of propias.transactions.filter(x => x.wallet_id === w.id)) await borrarOperacion(request, t.id)
  }
  await esperarRecalculo(request)
  for (const w of wallets) await request.delete(`/api/wallets/${w.id}`)
}

test.beforeAll(async ({ request }) => {
  await limpiarResiduos(request)
})

async function crearEscenario(request: APIRequestContext) {
  const wallet = await request.post('/api/wallets', { data: { name: 'E2E nueva operación', type: 'hardware' } })
  expect(wallet.ok()).toBe(true)
  const walletId = (await wallet.json() as { id: string }).id
  await registrarActivo(request, ACTIVO)
  const compra = await request.post('/api/transactions/manual', {
    data: { operationType: 'BUY_FIAT', asset: ACTIVO, amount: 10, costAsset: 'EUR', costAmount: 1000, pricePerUnit: 100, wallet_id: walletId, timestamp: `${ANIO}-01-10T12:00:00.000Z` },
  })
  expect(compra.ok()).toBe(true)
  await esperarRecalculo(request)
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

/** Elige una wallet en su selector con búsqueda (#551). */
async function elegirWallet(dialog: Locator, etiqueta: RegExp, nombre: string) {
  const combo = dialog.getByRole('combobox', { name: etiqueta })
  await combo.click()
  await combo.fill(nombre.slice(0, 8))
  await dialog.getByRole('option', { name: new RegExp(`^${nombre}`) }).click()
}

async function limpiar(request: APIRequestContext, walletId: string) {
  const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
  const filas = ((await lista.json()) as { transactions: { id: string }[] }).transactions
  for (const f of filas) await borrarOperacion(request, f.id)
  await esperarRecalculo(request)
  await request.delete(`/api/wallets/${walletId}`)
}

// El precio del día del formulario lo sirve el propio spec (#866): la cola real de precios (CoinGecko,
// Binance) puede tardar en CI. La vista previa pasa por el backend real (motor, validación y avisos):
// el backend acota su consulta de precio informativo y, con el precio que llega en el alta, no
// depende del proveedor. Los tests que necesitan otra respuesta registran su propia ruta, que tiene
// prioridad sobre esta.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/prices/historical?**', route => {
    const asset = new URL(route.request().url()).searchParams.get('asset') ?? ''
    // El activo inventado del spec no tiene precio, como con el proveedor real.
    const conPrecio = asset !== ACTIVO
    return route.fulfill({ json: { asset, date: '2024-01-01', price_eur: conPrecio ? 100 : null, source: conPrecio ? 'binance' : null } })
  })
})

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
    // El activo va antes que la wallet, como en la compra (#551): ofrece los activos con saldo.
    await elegirActivo(dialog, /^Activo vendido/, ACTIVO)
    await elegirWallet(dialog, /^Wallet/, 'E2E nueva operación')

    // Saldo actual de la wallet con «Máx.».
    await expect(dialog.getByText(/Saldo actual: /)).toContainText('10')
    await dialog.getByRole('button', { name: /Usar todo el saldo/ }).click()
    await expect(dialog.getByLabel(/^Cantidad vendida/)).toHaveValue('10')
    await dialog.getByLabel(/^Cantidad vendida/).fill('4')
    await dialog.getByLabel(/^EUR recibidos/).fill('800')

    // Resumen en vivo: 4 de 10 vendidas por 800 sobre un coste de 400 dan +400.
    const efecto = dialog.getByTestId('efecto-fiscal')
    await expect(efecto).toContainText('400,00', { timeout: 15_000 })
    // El saldo restante y la ayuda fiscal están en el detalle plegado.
    await dialog.getByRole('button', { name: 'Ver detalle y ayuda fiscal' }).click()
    await expect(dialog.getByRole('complementary', { name: 'Resumen en vivo' }).getByText(/Saldo actual de E2ENUEVAOP, tras la operación/)).toBeVisible()

    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    await expect(dialog.getByRole('heading', { name: 'Operación guardada' })).toBeVisible({ timeout: 30_000 })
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
  await expect(dialog.getByText('Elige el activo para ver el precio del día.')).toBeVisible()
  await expect.poll(() => consultas.filter(c => c.includes('saldos-wallet')).length).toBe(1)

  // Escribir busca en la lista local: ninguna consulta de precio ni de saldo por tecla.
  await combo.click()
  await combo.pressSequentially('bitc', { delay: 60 })
  await expect(dialog.getByRole('option', { name: /^BTC/ })).toBeVisible()
  expect(consultas.filter(c => c.includes('prices/historical'))).toEqual([])

  // «Otro activo»: aviso, símbolo validado al usarlo, y solo entonces se elige.
  await combo.fill('')
  await dialog.getByRole('option', { name: /^Otro activo/ }).click()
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
  await dialog.getByLabel('Buscar tipo de operación').fill('staking')
  await page.keyboard.press('Enter')
  const precio = dialog.getByLabel(/^Precio por unidad en EUR/)
  await expect(precio).toHaveAttribute('placeholder', '')
  await expect(precio).toHaveValue('')

  await elegirActivo(dialog, /^Token recibido/, 'BTC')
  await expect(dialog.getByText(/Precio del día: .* por BTC|No disponible, introdúcelo/)).toBeVisible({ timeout: 20_000 })

  await precio.fill('123')
  await expect(dialog.getByText('Introducido a mano')).toBeVisible()
  await elegirActivo(dialog, /^Token recibido/, 'ETH')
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
    const fecha = dialog.getByLabel(/^Fecha y hora/)
    await expect(fecha).toBeVisible()
    // Distancia entre dos campos: no depende de cuánto se haya desplazado el diálogo.
    const wallet = dialog.getByRole('combobox', { name: /^Wallet/ })
    const distancia = async () => (await fecha.boundingBox())!.y - (await wallet.boundingBox())!.y
    const antes = await distancia()
    await elegirActivo(dialog, /^Activo vendido/, ACTIVO)
    await elegirWallet(dialog, /^Wallet/, 'E2E nueva operación')
    await dialog.getByLabel(/^Cantidad vendida/).fill('4')
    await dialog.getByLabel(/^EUR recibidos/).fill('800')
    await expect(dialog.getByTestId('efecto-fiscal')).toContainText('400,00', { timeout: 15_000 })
    // Bajo carga el subpíxel varía (30,00001 frente a 29,99998): medio píxel de margen.
    expect(await distancia()).toBeCloseTo(antes, 0)
    // El diálogo tampoco cambia de alto ni de posición al pasar a la confirmación (#551).
    const caja = await dialog.boundingBox()
    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await expect(dialog.getByRole('heading', { name: 'Confirmar operación' })).toBeVisible()
    const despues = (await dialog.boundingBox())!
    for (const k of ['x', 'y', 'width', 'height'] as const) expect(despues[k], k).toBeCloseTo(caja![k], 0)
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
    await elegirWallet(dialog, /^Wallet de recepción/, 'E2E nueva operación')
    await dialog.getByRole('button', { name: /^Más datos/ }).click()
    await dialog.getByLabel(/^Hash de transacción/).fill('hash con espacios')
    await expect(dialog.getByRole('button', { name: 'Revisar y guardar' })).toBeDisabled()
    await dialog.getByLabel(/^Hash de transacción/).fill(hash)
    await dialog.getByLabel(/^Precio por unidad en EUR/).fill('5')
    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    await expect(dialog.getByRole('heading', { name: 'Operación guardada' })).toBeVisible({ timeout: 30_000 })
    const lista = await (await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)).json() as { transactions: { operation_type: string; tx_hash: string | null }[] }
    expect(lista.transactions.find(t => t.operation_type === 'AIRDROP')?.tx_hash).toBe(hash)
  } finally {
    await limpiar(request, walletId)
  }
})

// Traspaso entre wallets propias (#676): se guarda como el importado y mueve el saldo.
test('traspaso: no ofrece el origen como destino y mueve el saldo entre las dos wallets', async ({ page, request }) => {
  const walletId = await crearEscenario(request)
  const destino = await request.post('/api/wallets', { data: { name: 'E2E destino traspaso', type: 'hardware' } })
  const destinoId = (await destino.json() as { id: string }).id
  try {
    await page.goto('/history')
    await pulsarN(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Buscar tipo de operación').fill('traspaso')
    await page.keyboard.press('Enter')
    await dialog.getByLabel(/^Fecha y hora/).fill(`${ANIO}-06-10T12:00`)
    await elegirWallet(dialog, /^Wallet de origen/, 'E2E nueva operación')
    // El destino no ofrece la wallet de origen.
    const combo = dialog.getByRole('combobox', { name: /^Wallet de destino/ })
    await combo.click()
    await combo.fill('E2E')
    await expect(dialog.getByRole('option', { name: /^E2E nueva operación/ })).toHaveCount(0)
    await dialog.getByRole('option', { name: /^E2E destino traspaso/ }).click()
    await elegirActivo(dialog, /^Activo/, ACTIVO)
    await dialog.getByLabel(/^Cantidad que llega/).fill('3')
    await dialog.getByLabel(/^Comisión de red/).fill('0.5')
    const resumen = dialog.getByRole('complementary', { name: 'Resumen en vivo' })
    await expect(resumen).toContainText('−3,5')
    await expect(resumen).toContainText('en E2E destino traspaso')
    await expect(resumen.getByText('Efecto fiscal de la comisión')).toBeVisible()

    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    await expect(dialog.getByRole('heading', { name: 'Operación guardada' })).toBeVisible({ timeout: 30_000 })
    // Los saldos salen de los lotes, que se rehacen en segundo plano (#713).
    await esperarRecalculo(request)

    const saldos = await (await request.get('/api/v1/saldos-wallet')).json() as { asset: string; wallet_id: string; saldo: number }[]
    const de = (id: string) => saldos.filter(s => s.asset === ACTIVO && s.wallet_id === id).reduce((t, s) => t + s.saldo, 0)
    expect(de(walletId)).toBeCloseTo(6.5, 6)
    expect(de(destinoId)).toBeCloseTo(3, 6)
    const lista = await (await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)).json() as { transactions: { operation_type: string; destination_wallet_id: string | null; fee_asset: string | null }[] }
    expect(lista.transactions.find(t => t.operation_type === 'WITHDRAW')).toMatchObject({ destination_wallet_id: destinoId, fee_asset: ACTIVO })
  } finally {
    await limpiar(request, walletId)
    await request.delete(`/api/wallets/${destinoId}`)
  }
})

// Catálogo de CoinGecko (#677): el proveedor se sirve con page.route; nada se guarda hasta confirmar.
test('activo nuevo del catálogo: se busca con una acción, se distingue y se registra al guardar', async ({ page, request }) => {
  const simbolo = `E2EC${Date.now().toString().slice(-5)}`
  const wallet = await request.post('/api/wallets', { data: { name: 'E2E catálogo', type: 'hardware' } })
  const walletId = (await wallet.json() as { id: string }).id
  const busquedas: string[] = []
  await page.route('**/api/prices/catalogo?**', route => {
    busquedas.push(route.request().url())
    return route.fulfill({ json: { resultados: [
      { id: 'e2e-moneda-buena', symbol: simbolo, name: 'Moneda Buena', rank: 50 },
      { id: 'e2e-moneda-copia', symbol: simbolo, name: 'Moneda Copia', rank: null },
    ] } })
  })
  // El precio del día del activo del catálogo se pide por su id; el proveedor también se simula.
  const precios: string[] = []
  await page.route('**/api/prices/historical?**', route => {
    precios.push(route.request().url())
    return route.fulfill({ json: { asset: simbolo, date: '2024-01-01', price_eur: 10, source: 'coingecko' } })
  })
  try {
    await page.goto('/history')
    await pulsarN(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Buscar tipo de operación').fill('compra con eur')
    await page.keyboard.press('Enter')
    const combo = dialog.getByRole('combobox', { name: /^Activo comprado/ })
    await combo.click()
    await combo.pressSequentially('moneda', { delay: 40 })
    // Escribir no consulta el catálogo: solo la acción explícita.
    expect(busquedas).toEqual([])
    await dialog.getByRole('option', { name: /Buscar «moneda» en el catálogo/ }).click()
    await expect(dialog.getByRole('option', { name: /Moneda Copia/ })).toContainText('e2e-moneda-copia')
    expect(busquedas).toHaveLength(1)
    await dialog.getByRole('option', { name: /Moneda Buena/ }).click()
    await expect(combo).toHaveValue(simbolo)
    await expect.poll(() => precios.some(u => u.includes('coingeckoId=e2e-moneda-buena'))).toBe(true)

    await dialog.getByLabel(/^Cantidad recibida/).fill('2')
    await dialog.getByLabel(/^EUR pagados/).fill('20')
    await elegirWallet(dialog, /^Wallet/, 'E2E catálogo')
    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    // Antes de confirmar no existe el activo.
    const antes = await (await request.get('/api/settings/assets')).json() as { symbol: string }[]
    expect(antes.some(a => a.symbol === simbolo)).toBe(false)
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    await expect(dialog.getByRole('heading', { name: 'Operación guardada' })).toBeVisible({ timeout: 30_000 })
    const despues = await (await request.get('/api/settings/assets')).json() as { symbol: string; coingecko_id: string | null }[]
    expect(despues.find(a => a.symbol === simbolo)?.coingecko_id).toBe('e2e-moneda-buena')
  } finally {
    const lista = await (await request.get(`/api/transactions?search=${simbolo}&limit=50`)).json() as { transactions: { id: string }[] }
    for (const t of lista.transactions) await borrarOperacion(request, t.id)
    await esperarRecalculo(request)
    await request.delete(`/api/settings/assets/${simbolo}`)
    await request.delete(`/api/wallets/${walletId}`)
  }
})

// Quinta ronda (#551): descartar con cambios, saldo insuficiente junto al campo, error al guardar y móvil.
test('Escape con algo escrito pide confirmar el descarte; sin cambios cierra sin preguntar', async ({ page }) => {
  await page.goto('/portfolio')
  await pulsarN(page)
  const dialog = page.getByRole('dialog', { name: 'Nueva operación' })
  await dialog.getByLabel('Buscar tipo de operación').fill('compra con eur')
  await page.keyboard.press('Enter')
  await dialog.getByLabel(/^Cantidad recibida/).fill('2')
  await page.keyboard.press('Escape')
  const confirmar = page.getByRole('alertdialog', { name: '¿Descartar la operación?' })
  await expect(confirmar).toBeVisible()
  await expect(confirmar.getByRole('button', { name: 'Seguir editando' })).toBeFocused()
  // Escape vuelve al formulario con lo escrito.
  await page.keyboard.press('Escape')
  await expect(confirmar).toHaveCount(0)
  await expect(dialog.getByLabel(/^Cantidad recibida/)).toHaveValue('2')
  // Un clic fuera justo después de escribir también pregunta (antes se cerraba a veces).
  await dialog.getByLabel(/^Cantidad recibida/).fill('3')
  await page.mouse.click(4, 4)
  await expect(confirmar).toBeVisible()
  await confirmar.getByRole('button', { name: 'Seguir editando' }).click()
  await dialog.getByRole('button', { name: 'Cerrar' }).click()
  await confirmar.getByRole('button', { name: 'Descartar la operación' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('vender más de lo que hay avisa junto a la cantidad pero deja guardar', async ({ page, request }) => {
  const walletId = await crearEscenario(request)
  try {
    await page.goto('/portfolio')
    await pulsarN(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Buscar tipo de operación').fill('venta a eur')
    await page.keyboard.press('Enter')
    await dialog.getByLabel(/^Fecha y hora/).fill(`${ANIO}-06-10T12:00`)
    await elegirActivo(dialog, /^Activo vendido/, ACTIVO)
    await elegirWallet(dialog, /^Wallet/, 'E2E nueva operación')
    const cantidad = dialog.getByLabel(/^Cantidad vendida/)
    await cantidad.fill('25')
    await dialog.getByLabel(/^EUR recibidos/).fill('100')
    const idAviso = await cantidad.getAttribute('aria-describedby')
    expect(idAviso).toBeTruthy()
    await expect(dialog.locator(`[id="${idAviso}"]`)).toContainText(/faltan 15 E2ENUEVAOP.*Puedes guardarla igualmente/, { timeout: 15_000 })
    await expect(dialog.getByRole('button', { name: 'Revisar y guardar' })).toBeEnabled()
  } finally {
    await limpiar(request, walletId)
  }
})

test('el rechazo del servidor por una fecha imposible se muestra al guardar (#720)', async ({ page, request }) => {
  const wallet = await request.post('/api/wallets', { data: { name: 'E2E rechazo fecha', type: 'exchange' } })
  const walletId = (await wallet.json() as { id: string }).id
  const mensaje = 'La fecha no puede ser anterior al 1 de enero de 2009'
  await page.route('**/api/transactions/manual', route => (route.request().method() === 'POST'
    ? route.fulfill({ status: 400, json: { error: mensaje } }) : route.fallback()))
  try {
    await page.goto('/portfolio')
    await pulsarN(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Buscar tipo de operación').fill('depósito eur')
    await page.keyboard.press('Enter')
    await dialog.getByLabel(/^Importe en EUR/).fill('123')
    await elegirWallet(dialog, /^Exchange o plataforma/, 'E2E rechazo fecha')
    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    const alerta = dialog.getByRole('alert')
    await expect(alerta).toContainText('No se ha guardado la operación')
    await expect(alerta).toContainText(mensaje)
    await expect(alerta.getByRole('button', { name: 'Reintentar' })).toHaveCount(0)
  } finally {
    await request.delete(`/api/wallets/${walletId}`)
  }
})

test('si falla el guardado, mensaje propio con «Reintentar»; un depósito de EUR no muestra precio del día', async ({ page, request }) => {
  const wallet = await request.post('/api/wallets', { data: { name: 'E2E error guardado', type: 'exchange' } })
  const walletId = (await wallet.json() as { id: string }).id
  let fallar = true
  await page.route('**/api/transactions/manual', route => (fallar && route.request().method() === 'POST'
    ? route.fulfill({ status: 500, json: { error: 'Internal Server Error' } }) : route.fallback()))
  try {
    await page.goto('/portfolio')
    await pulsarN(page)
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Buscar tipo de operación').fill('depósito eur')
    await page.keyboard.press('Enter')
    await dialog.getByLabel(/^Importe en EUR/).fill('123')
    await elegirWallet(dialog, /^Exchange o plataforma/, 'E2E error guardado')
    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await expect(dialog.getByText(/^Precio (del día|por unidad) de/)).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    const alerta = dialog.getByRole('alert')
    await expect(alerta).toContainText('No se ha guardado la operación')
    await expect(alerta).not.toContainText('Internal Server Error')
    fallar = false
    await alerta.getByRole('button', { name: 'Reintentar' }).click()
    await expect(dialog.getByRole('heading', { name: 'Operación guardada' })).toBeVisible({ timeout: 30_000 })
  } finally {
    const propias = await (await request.get(`/api/transactions?wallet_id=${walletId}&limit=50`)).json() as { transactions: { id: string; wallet_id: string }[] }
    for (const t of propias.transactions.filter(x => x.wallet_id === walletId)) await borrarOperacion(request, t.id)
    await esperarRecalculo(request)
    await request.delete(`/api/wallets/${walletId}`)
  }
})

test('móvil: el resumen es una barra de una línea que se despliega y el «+» de la barra tiene 44 px de zona pulsable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/history')
  const mas = page.getByRole('button', { name: 'Nueva operación' }).first()
  // El «+» se ve con la caja común de los iconos de la barra (32 px), pero su zona pulsable llega a 44 px.
  const caja = (await mas.boundingBox())!
  expect(Math.round(caja.height)).toBe(32)
  const alBorde = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label') ?? null,
    [caja.x - 5, caja.y + caja.height / 2])
  expect(alBorde).toBe('Nueva operación')
  await mas.click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Buscar tipo de operación').fill('compra con eur')
  await page.keyboard.press('Enter')
  const resumen = dialog.getByRole('button', { name: /^Resumen/ })
  await expect(resumen).toHaveAttribute('aria-expanded', 'false')
  expect((await resumen.boundingBox())!.height).toBeLessThanOrEqual(56)
  await resumen.click()
  await expect(resumen).toHaveAttribute('aria-expanded', 'true')
  await expect(dialog.getByRole('complementary', { name: 'Resumen en vivo' }).getByText('En tu cartera')).toBeVisible()
})

// Sexta ronda (#551): «+» compacto en la barra y botón completo solo en las cabeceras de Historial e Importar.
test('el botón completo está en Historial e Importar y no en otras pestañas; el «+» de la barra lleva tooltip', async ({ page }) => {
  for (const [ruta, completo] of [['/history', true], ['/import', true], ['/portfolio', false], ['/fiscal', false]] as const) {
    await page.goto(ruta)
    const botones = page.getByRole('button', { name: 'Nueva operación' })
    await expect(botones.first()).toBeVisible()
    await expect(page.getByRole('main').getByRole('button', { name: 'Nueva operación' }).filter({ hasText: 'Nueva operación' })).toHaveCount(completo ? 1 : 0)
  }
  const mas = page.getByRole('button', { name: 'Nueva operación' }).first()
  await mas.hover()
  await expect(page.getByRole('tooltip')).toHaveText('Nueva operación (N)')
  await expect(mas).toHaveAttribute('aria-keyshortcuts', 'N')
})

// Séptima ronda (#551): los iconos de la barra miden lo mismo que el indicador de estado y entre sí, y el botón
// completo, lo mismo que «Exportar» y «Más» de la cabecera del Historial, en escritorio y en móvil.
for (const [vista, ancho, alto] of [['escritorio', 1440, 900], ['móvil', 390, 844]] as const) {
  test(`${vista}: los dos accesos a «Nueva operación» miden lo mismo que los botones de su zona`, async ({ page }) => {
    await page.setViewportSize({ width: ancho, height: alto })
    await page.goto('/history')
    const medir = (l: Locator) => l.evaluate(e => {
      const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); const svg = e.querySelector('svg')!.getBoundingClientRect()
      return { w: r.width, h: r.height, radio: cs.borderRadius, borde: cs.borderTopWidth, letra: cs.fontSize, icono: svg.width, arriba: r.top }
    })
    type Medida = Awaited<ReturnType<typeof medir>>
    // Bajo carga el navegador da diferencias de milésimas de píxel (156,0034 frente a 156) que no son un fallo (#744):
    // las medidas numéricas se comparan con menos de medio píxel de diferencia; el radio, el borde y la letra, exactas.
    const NUMERICAS = ['w', 'h', 'icono', 'arriba'] as const
    const igual = (a: Medida, b: Medida, claves: readonly (keyof Medida)[], etiqueta: string) => {
      for (const k of claves) {
        if ((NUMERICAS as readonly string[]).includes(k)) expect(a[k] as number, `${etiqueta}: ${k}`).toBeCloseTo(b[k] as number, 0)
        else expect(a[k], `${etiqueta}: ${k}`).toBe(b[k])
      }
    }
    const icono = await medir(page.getByRole('button', { name: 'Nueva operación' }).first())
    for (const [k, v] of [['w', 32], ['h', 32], ['icono', 16]] as const) expect(icono[k], k).toBeCloseTo(v, 0)
    expect([icono.radio, icono.borde]).toEqual(['8px', '1px'])
    const estado = await page.getByRole('button', { name: /Pulsa para refrescar los precios$/ }).evaluate(e => e.getBoundingClientRect())
    expect(icono.h, 'alto frente al estado').toBeCloseTo(estado.height, 0)
    expect(icono.arriba, 'posición frente al estado').toBeCloseTo(estado.top, 0)
    const vecinos = ['Ocultar importes', /^Avisos del sistema/, ...(vista === 'móvil' ? ['Abrir el menú', 'Vista: moneda y tema'] : ['Atajos de teclado'])]
    const todas = ['w', 'h', 'radio', 'borde', 'letra', 'icono', 'arriba'] as const
    for (const nombre of vecinos) igual(await medir(page.getByRole('button', { name: nombre })), icono, todas, String(nombre))
    const cabecera = page.getByRole('main')
    const completo = await medir(cabecera.getByRole('button', { name: 'Nueva operación' }))
    const masMenu = await medir(cabecera.getByRole('button', { name: 'Más', exact: true }))
    igual(completo, masMenu, ['h', 'radio', 'borde', 'letra', 'icono', 'arriba'], 'cabecera')
  })
}

// #866: la simulación lenta o sin respuesta no deja el resumen en «Calculando…» sin límite.
/** Abre «Venta a EUR» y rellena una venta de 4 por 800 sobre el lote del escenario. */
async function rellenarVenta(page: Page) {
  await page.goto('/history')
  await pulsarN(page)
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Buscar tipo de operación').fill('venta a eur')
  await page.keyboard.press('Enter')
  await dialog.getByLabel(/^Fecha y hora/).fill(`${ANIO}-06-10T12:00`)
  await elegirActivo(dialog, /^Activo vendido/, ACTIVO)
  await elegirWallet(dialog, /^Wallet/, 'E2E nueva operación')
  await dialog.getByLabel(/^Cantidad vendida/).fill('4')
  await dialog.getByLabel(/^EUR recibidos/).fill('800')
  return { dialog, resumen: dialog.getByRole('complementary', { name: 'Resumen en vivo' }) }
}

test('la simulación que no contesta: primero «Calculando…» y, al vencer el límite, el texto de la tardanza', async ({ page, request }) => {
  const walletId = await crearEscenario(request)
  let liberar: () => void = () => {}
  const bloqueada = new Promise<void>(resolve => { liberar = resolve })
  await page.route('**/api/transactions/manual/preview', async route => {
    await bloqueada
    await route.abort().catch(() => {})
  })
  // Reloj de la página controlado: el límite de 25 s se salta sin esperarlo.
  await page.clock.install()
  try {
    const { dialog, resumen } = await rellenarVenta(page)
    await page.clock.runFor(1_000)
    await expect(resumen).toHaveAttribute('aria-busy', 'true')
    await expect(dialog.getByTestId('efecto-fiscal').getByText('Calculando…')).toBeAttached()
    await page.clock.runFor(26_000)
    await expect(resumen.getByText('La simulación tarda más de lo normal. Se calculará al guardar.')).toBeVisible()
    await expect(resumen).toHaveAttribute('aria-busy', 'false')
    await expect(resumen).not.toContainText('Calculando…')
    await expect(dialog.getByRole('button', { name: 'Revisar y guardar' })).toBeEnabled()
  } finally {
    liberar()
    await limpiar(request, walletId)
  }
})

test('con la simulación sin respuesta se llega a «Revisar y guardar» y se puede guardar sin efecto estimado', async ({ page, request }) => {
  const walletId = await crearEscenario(request)
  let liberar: () => void = () => {}
  const bloqueada = new Promise<void>(resolve => { liberar = resolve })
  // Solo se bloquea la vista previa; el guardado va al backend real.
  await page.route('**/api/transactions/manual/preview', async route => {
    await bloqueada
    await route.abort().catch(() => {})
  })
  await page.clock.install()
  try {
    const { dialog } = await rellenarVenta(page)
    await page.clock.runFor(1_000)
    await dialog.getByRole('button', { name: 'Revisar y guardar' }).click()
    await page.clock.runFor(26_000)
    await expect(dialog.getByText('La simulación tarda más de lo normal. Se calculará al guardar.')).toBeVisible()
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Confirmar y guardar' }).click()
    await expect(dialog.getByRole('heading', { name: 'Operación guardada' })).toBeVisible({ timeout: 30_000 })
  } finally {
    liberar()
    await limpiar(request, walletId)
  }
})

test('la simulación retrasada pero dentro del límite acaba mostrando el efecto', async ({ page, request }) => {
  const walletId = await crearEscenario(request)
  let liberar: () => void = () => {}
  const retenida = new Promise<void>(resolve => { liberar = resolve })
  await page.route('**/api/transactions/manual/preview', async route => {
    await retenida
    await route.fallback()
  })
  try {
    const { dialog, resumen } = await rellenarVenta(page)
    await expect(resumen).toHaveAttribute('aria-busy', 'true')
    await expect(dialog.getByTestId('efecto-fiscal')).not.toContainText('400,00')
    liberar()
    await expect(dialog.getByTestId('efecto-fiscal')).toContainText('400,00')
    await expect(resumen).toHaveAttribute('aria-busy', 'false')
    await expect(resumen).not.toContainText('La simulación tarda')
  } finally {
    liberar()
    await limpiar(request, walletId)
  }
})

test('precio del día: con precio se ve la cifra y sin precio del servidor, el texto de «No disponible»', async ({ page }) => {
  await page.goto('/portfolio')
  await pulsarN(page)
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Buscar tipo de operación').fill('staking')
  await page.keyboard.press('Enter')
  await elegirActivo(dialog, /^Token recibido/, 'BTC')
  await expect(dialog.getByText(/Precio del día: .*100.* por BTC/)).toBeVisible()
  await expect(dialog.getByText('No disponible, introdúcelo')).toHaveCount(0)
  // El activo inventado del spec no tiene precio: el servidor devuelve null (nunca 0).
  await registrarActivo(page.request, ACTIVO)
  try {
    await page.reload()
    await pulsarN(page)
    await dialog.getByLabel('Buscar tipo de operación').fill('staking')
    await page.keyboard.press('Enter')
    await elegirActivo(dialog, /^Token recibido/, ACTIVO)
    await expect(dialog.getByText('No disponible, introdúcelo')).toBeVisible()
  } finally {
    await page.request.delete(`/api/settings/assets/${ACTIVO}`)
  }
})
