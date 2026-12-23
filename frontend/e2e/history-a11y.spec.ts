import { expect, test, type Page } from './base'
import { axeEstable } from './axe'
import { abrirMasFiltros } from './historyHelpers'
import { borrarOperacion, esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// Teclado en Historial (#351): foco visible, panel de detalle (#373) y borrado
// cancelable.
// La auditoría con axe de todas las vistas está en a11y.spec.ts (#356). No
// modifica datos: el borrado solo se abre y se cancela.

async function openHistory(page: Page, theme: 'dark' | 'light') {
  await page.emulateMedia({ colorScheme: theme })
  await page.goto('/history')
  await page.waitForLoadState('networkidle').catch(() => { /* el WebSocket puede mantenerla abierta */ })
  await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme)
  await expect(page.getByRole('table')).toBeVisible()
}

test('teclado: foco visible, acciones de la fila y borrado cancelable con Esc', async ({ page }) => {
  await openHistory(page, 'dark')

  // Las acciones de la fila son visibles al recibir el foco.
  const editar = page.getByRole('button', { name: 'Editar transacción' }).first()
  await editar.focus()
  await expect(editar.locator('..')).toHaveCSS('opacity', '1')

  // Borrado: el foco va a «Cancelar», Esc cancela y el foco vuelve al botón.
  const borrar = page.getByRole('button', { name: 'Eliminar transacción' }).first()
  if (await borrar.count() === 0) return // sin transacciones manuales en estos datos
  await borrar.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Cancelar' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('group', { name: /Confirmar el borrado/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Eliminar transacción' }).first()).toBeFocused()
})

test('panel de detalle (#373): se abre con teclado, navega y Esc devuelve el foco', async ({ page }) => {
  await openHistory(page, 'dark')
  const abrir = page.getByRole('button', { name: 'Ver detalle' }).first()
  await expect(abrir).toHaveAttribute('aria-haspopup', 'dialog')
  await abrir.focus()
  await page.keyboard.press('Enter')

  // Diálogo con nombre, foco inicial en «Cerrar» y URL compartible (?tx=).
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Cerrar el detalle' })).toBeFocused()
  await expect(page).toHaveURL(/[?&]tx=/)
  await expect(dialog.getByRole('heading', { name: 'Flujo FIFO' })).toBeVisible()
  const titulo = await dialog.getByRole('heading', { level: 2 }).textContent()

  // Siguiente cambia de transacción sin cerrar el panel; Anterior vuelve.
  const siguiente = dialog.getByRole('button', { name: 'Transacción siguiente' })
  if (await siguiente.isEnabled()) {
    const antes = page.url()
    await siguiente.click()
    await expect(page).not.toHaveURL(antes)
    await dialog.getByRole('button', { name: 'Transacción anterior' }).click()
    await expect(page).toHaveURL(antes)
    await expect(dialog.getByRole('heading', { level: 2 })).toHaveText(titulo ?? '')
  }

  // Esc cierra, quita ?tx= y devuelve el foco al botón que lo abrió.
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page).not.toHaveURL(/[?&]tx=/)
  await expect(abrir).toBeFocused()
})

test('panel de detalle (#373): una operación relacionada se abre en el mismo panel', async ({ page }) => {
  await openHistory(page, 'dark')
  // Una venta consume lotes: su vida del lote enlaza con la compra de origen.
  await page.goto('/history?tipo=SELL')
  await expect(page.getByRole('table')).toBeVisible()
  const ver = page.getByRole('button', { name: 'Ver detalle' }).first()
  if (await ver.count() === 0) return // sin ventas en estos datos
  await ver.click()
  const dialog = page.getByRole('dialog')
  // El recorrido de la vida del lote (#556) enlaza con la compra que lo abrió.
  const vida = dialog.locator('section', { has: page.getByRole('heading', { name: 'Vida del lote' }) })
  const origen = vida.getByRole('list', { name: 'Recorrido del lote' }).getByRole('button').first()
  if (await origen.count() === 0) return
  const antes = page.url()
  await origen.click()
  await expect(page).not.toHaveURL(antes)
  await expect(dialog).toBeVisible()
})

test('estadísticas (#376): siguen a los filtros y el gráfico alterna número y valor sin pedir nada', async ({ page }) => {
  await openHistory(page, 'dark')
  const resumen = page.getByRole('region', { name: /Resumen/ })
  await expect(resumen).toBeVisible({ timeout: 15_000 })
  await expect(resumen).not.toContainText('según los filtros')
  // El número de operaciones va en un chip de la cabecera del resumen (#407, #553).
  const cabecera = resumen.getByText(/^[\d.]+ operaci(ón|ones)$/)
  const total = await cabecera.textContent()

  // Con un filtro, el resumen se rotula y cambia.
  await page.goto('/history?tipo=SELL')
  // Las estadísticas filtradas son una consulta nueva: con la CPU cargada superan los 5 s por defecto.
  await expect(resumen).toContainText('según los filtros', { timeout: 15_000 })
  await expect(cabecera).not.toHaveText(total ?? '', { timeout: 15_000 })

  // Abrir la analítica y cambiar de modo no lanza peticiones de estadísticas.
  const analitica = page.getByRole('button', { name: /Analítica de actividad/ })
  if (await analitica.getAttribute('aria-expanded') === 'false') await analitica.click()
  const peticiones: string[] = []
  page.on('request', r => { if (r.url().includes('/historial/estadisticas')) peticiones.push(r.url()) })
  const grupo = page.getByRole('group', { name: 'Medida del gráfico' })
  const valor = grupo.getByRole('button', { name: 'Valor' })
  await valor.focus()
  await page.keyboard.press('Enter')
  await expect(valor).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('table', { name: /Valor en (EUR|USD) por/ })).toBeAttached()
  await grupo.getByRole('button', { name: 'Número' }).click()
  await expect(page.getByRole('table', { name: /Operaciones por/ })).toBeAttached()
  expect(peticiones).toEqual([])
})

// Edición de importadas (#378). Solo lectura: nada se guarda ni se restaura (la
// simulación del efecto fiscal, #551, es un POST que no escribe y se excluye);
// la sección de cambios se prueba con una respuesta simulada del detalle.
test('importada (#378): el modal avisa del archivo, tiene nombre y cancelar no guarda nada', async ({ page }) => {
  await openHistory(page, 'dark')
  const escrituras: string[] = []
  page.on('request', r => { if (['PUT', 'POST', 'DELETE'].includes(r.method()) && r.url().includes('/transactions') && !r.url().endsWith('/manual/preview')) escrituras.push(r.url()) })
  const fila = page.locator('tbody tr').filter({ hasNot: page.getByText('Añadida manualmente') }).filter({ has: page.getByRole('button', { name: 'Editar transacción' }) }).first()
  await fila.getByRole('button', { name: 'Editar transacción' }).focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Editar operación' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Transacción importada')
  await expect(dialog).toContainText('Podrás restaurarlos desde su detalle')
  const { violations } = await (await axeEstable(page)).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include('[role="dialog"]').analyze()
  expect(violations.map(v => v.id)).toEqual([])
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  expect(escrituras).toEqual([])
})

test('filtro «Editadas» (#378, #552): conmutador accesible, en la URL y contado en «Filtros»', async ({ page }) => {
  await openHistory(page, 'dark')
  await abrirMasFiltros(page)
  const boton = page.getByRole('button', { name: 'Editadas', exact: true })
  await expect(boton).toHaveAttribute('aria-pressed', 'false')
  await boton.click()
  await expect(boton).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/[?&]editadas=1/)
  // Sin chip aparte (#552): el filtro se ve en su conmutador y cuenta en «Filtros».
  await expect(page.getByRole('button', { name: /^Filtros(,|$)/ })).toHaveAccessibleName('Filtros, 1 activo')
  await expect(page.getByText('Solo editadas', { exact: true })).toHaveCount(0)
})

test('panel de una importada editada (#378): cambios, restaurar con confirmación cancelable y axe', async ({ page }) => {
  await page.route('**/api/v1/transactions/*/detalle', async route => {
    const res = await route.fetch()
    const body = await res.json()
    const t = body.transaction
    t.manually_added = false
    t.original_import = {
      operation_type: t.operation_type, timestamp: t.timestamp, asset: t.asset,
      amount: Number(t.amount) + 1, amount_net: Number(t.amount_net) + 1,
      cost_asset: t.cost_asset, cost_amount: t.cost_amount, price_per_unit: t.price_per_unit,
      fee_asset: t.fee_asset, fee_amount: t.fee_amount, wallet_id: t.wallet_id,
      destination_wallet_id: t.destination_wallet_id, destination_pending: t.destination_pending ?? false,
    }
    await route.fulfill({ response: res, json: body })
  })
  const escrituras: string[] = []
  page.on('request', r => { if (r.method() !== 'GET' && r.url().includes('/transactions') && !r.url().endsWith('/manual/preview')) escrituras.push(r.url()) })
  await openHistory(page, 'dark')
  await page.getByRole('button', { name: 'Ver detalle' }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: 'Editada a mano' })).toBeVisible()
  await expect(dialog.getByRole('table', { name: 'Cambios respecto a los valores importados' })).toContainText('Cantidad')

  const restaurar = dialog.getByRole('button', { name: 'Restaurar original' })
  await restaurar.click()
  const confirmar = dialog.getByRole('group', { name: /Confirmar la restauración/ })
  await expect(confirmar.getByRole('button', { name: 'Cancelar' })).toBeFocused()
  // Esc cancela la confirmación sin cerrar el panel y devuelve el foco.
  await page.keyboard.press('Escape')
  await expect(confirmar).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(restaurar).toBeFocused()

  const { violations } = await (await axeEstable(page)).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include('[role="dialog"]').analyze()
  expect(violations.map(v => v.id)).toEqual([])
  expect(escrituras).toEqual([])
})

test.describe('hora del asistente en la zona de la app (#378)', () => {
  // Navegador en otra zona: el campo debe mostrar la hora de la app, la misma de la fila.
  test.use({ timezoneId: 'America/New_York' })

  test('al editar, la fecha muestra la hora de la fila (no UTC ni la del navegador) y cancelar no guarda', async ({ page }) => {
    await openHistory(page, 'dark')
    // Un tipo del catálogo del asistente (BUY/SELL genéricos no lo están y
    // abren en «Tipo»): así abre directamente en los detalles, con la fecha.
    const tipos = ['STAKING_REWARD', 'DEPOSIT_FIAT', 'WITHDRAW', 'DEPOSIT_CRYPTO', 'TRANSFER_INTERNAL']
    const respuesta = page.waitForResponse(r => r.url().includes('/api/transactions?') && r.url().includes('STAKING_REWARD'))
    await page.goto(`/history?tipo=${tipos.join(',')}`)
    await respuesta
    await page.waitForLoadState('networkidle').catch(() => { /* WebSocket abierto */ })
    const fila = page.locator('tbody tr').filter({ has: page.getByRole('button', { name: 'Editar transacción' }) }).first()
    const escrituras: string[] = []
    page.on('request', r => { if (r.method() !== 'GET' && r.url().includes('/transactions') && !r.url().endsWith('/manual/preview')) escrituras.push(r.url()) })
    const hora = (await fila.locator('td').first().locator('.mono').textContent())?.trim() ?? ''
    expect(hora).toMatch(/^\d{2}:\d{2}$/)
    await fila.getByRole('button', { name: 'Editar transacción' }).focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Editar operación' })
    // Con segundos «:00» el navegador los omite del valor del campo.
    await expect(dialog.locator('input[type="datetime-local"]')).toHaveValue(new RegExp(`T${hora}(:\\d{2})?$`))
    await page.keyboard.press('Escape')
    expect(escrituras).toEqual([])
  })
})

test('saldo corrido (#380): con un activo filtrado, columna «Saldo», saldo actual y axe', async ({ page }) => {
  await openHistory(page, 'dark')
  // Un activo con transacciones (datos locales o semilla de CI), leído de la API:
  // en la interfaz, sin iconos, el icono pinta sus iniciales con el mismo estilo.
  const lista = await (await page.request.get('/api/transactions?limit=1')).json() as { transactions: { asset: string }[] }
  const activo = lista.transactions[0]?.asset ?? ''
  expect(activo).toMatch(/^[A-Z0-9]+$/)
  await page.goto(`/history?activo=${activo}`)
  await expect(page.getByRole('columnheader', { name: `Saldo ${activo}` })).toBeVisible()
  await expect(page.getByText(/Saldo actual:/)).toBeVisible()
  await expect(page.locator('tbody td').filter({ hasText: new RegExp(` ${activo}$`) }).first()).toBeVisible()

  // Sin activo filtrado no hay columna.
  await page.goto('/history')
  await expect(page.getByRole('table')).toBeVisible()
  await expect(page.getByRole('columnheader', { name: /^Saldo / })).toHaveCount(0)

  await page.goto(`/history?activo=${activo}`)
  await expect(page.getByRole('columnheader', { name: `Saldo ${activo}` })).toBeVisible()
  for (const theme of ['dark', 'light'] as const) {
    // Sin transiciones y con una pausa: axe no debe medir colores a medio cambiar.
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme)
    await page.waitForTimeout(400)
    const { violations } = await (await axeEstable(page)).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include('main').analyze()
    expect(violations.map(v => `${theme}: ${v.id}`)).toEqual([])
  }
})

// #715: el foco de teclado se ve en la fila y en la pestaña de vistas. Crea su
// operación y su vista por API y alcanza ambas con Tab real (no con focus()).
test.describe('foco visible (#715)', () => {
  const ACTIVO = 'E2EFOCO'
  const NOMBRE_VISTA = 'e2e-foco-715'
  const sinSombra = (v: string) => v === 'none' || v === ''

  let walletId: string | undefined

  test.afterEach(async ({ request }) => {
    const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
    if (lista.ok()) {
      for (const f of ((await lista.json()) as { transactions: { id: string }[] }).transactions) await borrarOperacion(request, f.id)
    }
    await esperarRecalculo(request)
    if (walletId) await request.delete(`/api/wallets/${walletId}`)
    const vistas = await request.get('/api/v1/historial/vistas')
    if (vistas.ok()) {
      for (const v of ((await vistas.json()) as { vistas: { id: string; nombre: string }[] }).vistas.filter(x => x.nombre === NOMBRE_VISTA)) {
        await request.delete(`/api/v1/historial/vistas/${v.id}`)
      }
    }
  })

  /** Pulsa Tab hasta que el foco cae en el elemento; falla si no llega en `max` pulsaciones. */
  async function tabHasta(page: Page, selector: string, max = 80) {
    for (let i = 0; i < max; i++) {
      await page.keyboard.press('Tab')
      if (await page.evaluate(sel => document.activeElement?.matches(sel) ?? false, selector)) return
    }
    throw new Error(`Tab no llegó a ${selector} en ${max} pulsaciones`)
  }

  test('la fila y la pestaña de vistas enfocadas con Tab muestran un anillo dentro de su contenedor', async ({ page, request }) => {
    const wallet = await request.post('/api/wallets', { data: { name: 'E2E foco 715', type: 'hardware' } })
    expect(wallet.ok()).toBe(true)
    walletId = (await wallet.json() as { id: string }).id
    await registrarActivo(request, ACTIVO)
    const compra = await request.post('/api/transactions/manual', {
      data: { operationType: 'BUY_FIAT', asset: ACTIVO, wallet_id: walletId, amount: 1, costAsset: 'EUR', costAmount: 100, pricePerUnit: 100, timestamp: '2024-01-10T12:00:00.000Z' },
    })
    expect(compra.ok()).toBe(true)
    const vista = await request.post('/api/v1/historial/vistas', {
      data: { nombre: NOMBRE_VISTA, predeterminada: false, filtros: { sort: 'fecha', dir: 'desc' } },
    })
    expect(vista.ok()).toBe(true)

    await page.goto(`/history?buscar=${ACTIVO}`)
    const pestanas = page.getByRole('tablist', { name: 'Vistas guardadas' })
    await expect(pestanas.getByRole('tab', { name: NOMBRE_VISTA })).toBeVisible()
    await expect(page.locator('tbody tr[data-row-index]')).toHaveCount(1)

    // Pestaña: solo la seleccionada entra en el orden de Tab; el anillo no sobresale del contenedor.
    await tabHasta(page, '[role="tab"][aria-selected="true"]')
    const tab = pestanas.locator('[role="tab"]:focus-visible')
    await expect(tab).toHaveCount(1)
    expect(await tab.evaluate(el => getComputedStyle(el).boxShadow)).toMatch(/inset/)
    const caja = await tab.boundingBox()
    const contenedor = await pestanas.boundingBox()
    expect(caja && contenedor).toBeTruthy()
    expect(caja!.x).toBeGreaterThanOrEqual(contenedor!.x)
    expect(caja!.y).toBeGreaterThanOrEqual(contenedor!.y)
    expect(caja!.x + caja!.width).toBeLessThanOrEqual(contenedor!.x + contenedor!.width + 0.5)
    expect(caja!.y + caja!.height).toBeLessThanOrEqual(contenedor!.y + contenedor!.height + 1.5) // la pestaña subrayada baja 1 px (-mb-px) para cubrir el borde

    // Fila: con Tab llega a la primera fila de la tabla y el anillo está en el estilo calculado.
    await tabHasta(page, 'tbody tr[data-row-index]')
    const fila = page.locator('tbody tr[data-row-index]:focus-visible')
    await expect(fila).toHaveCount(1)
    expect(sinSombra(await fila.evaluate(el => getComputedStyle(el).boxShadow))).toBe(false)
  })
})
