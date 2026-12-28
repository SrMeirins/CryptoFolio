import { expect, test } from './base'
import { borrarOperacion, esperarRecalculo } from './recalculo'
import { registrarActivo } from './activos'

// Activo sin ninguna cotización (#838): la preparación del P&L diario (#334) no
// se queda pendiente para siempre; termina, el resumen de 7 días se carga y
// señala el activo como sin precio. Datos sintéticos creados por API (activo
// inventado, sin precio en ninguna fuente) y borrados al terminar.

const ACTIVO = 'E2ESINCOTIZ'
const WALLET = 'E2E sin cotización 838'

test.describe('activo sin cotización (#838)', () => {
  // Cada paso va en su try/finally: si uno falla, los siguientes se ejecutan igual y no
  // queda nada (operaciones, wallet ni activo del catálogo), tampoco tras un test fallido.
  async function limpiar(request: import('@playwright/test').APIRequestContext) {
    try {
      const lista = await request.get(`/api/transactions?search=${ACTIVO}&limit=50`)
      if (lista.ok()) {
        for (const f of ((await lista.json()) as { transactions: { id: string }[] }).transactions) await borrarOperacion(request, f.id)
      }
    } finally {
      try {
        await esperarRecalculo(request)
      } finally {
        try {
          const wallets = await request.get('/api/wallets')
          if (wallets.ok()) {
            for (const w of ((await wallets.json()) as { id: string; name: string }[]).filter(x => x.name === WALLET)) await request.delete(`/api/wallets/${w.id}`)
          }
        } finally {
          await request.delete(`/api/settings/assets/${ACTIVO}`)
        }
      }
    }
  }

  test.beforeEach(async ({ page, request }) => {
    await limpiar(request)
    // El panel se fuerza abierto solo en el navegador de la prueba.
    await page.route('**/api/settings/config', async route => {
      if (route.request().method() !== 'GET') return route.continue()
      const res = await route.fetch()
      const json = await res.json() as Record<string, string>
      json.dashboard_diseno = JSON.stringify({ orden: [], ocultos: [], contraidos: [] })
      await route.fulfill({ response: res, json })
    })
  })
  test.afterEach(async ({ page, request }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' })
    await limpiar(request)
  })

  test('la preparación termina y el resumen de 7 días señala el activo sin precio', async ({ page, request }) => {
    test.setTimeout(240_000)
    const wallet = await request.post('/api/wallets', { data: { name: WALLET, type: 'hardware' } })
    expect(wallet.ok()).toBe(true)
    const walletId = (await wallet.json() as { id: string }).id
    await registrarActivo(request, ACTIVO)
    const hace3 = new Date(Date.now() - 3 * 86_400_000).toISOString()
    const alta = await request.post('/api/transactions/manual', {
      data: { operationType: 'STAKING_REWARD', asset: ACTIVO, wallet_id: walletId, amount: 3, notes: 'e2e #838', timestamp: hace3 },
    })
    expect(alta.ok()).toBe(true)
    await esperarRecalculo(request)

    // Con el activo en cartera y sin cotización, la preparación acaba.
    await expect.poll(async () => ((await (await request.get('/api/v1/pnl/preparacion')).json()) as { completo: boolean }).completo,
      { timeout: 180_000, intervals: [1000, 2000, 5000] }).toBe(true)
    const pnl = await (await request.get('/api/v1/pnl/daily')).json() as { refreshing: boolean; sinPrecio: string[] }
    expect(pnl.refreshing).toBe(false)
    expect(pnl.sinPrecio).toContain(ACTIVO)

    // El Dashboard carga el resumen de 7 días y el aviso sale una sola vez, en P&L diario.
    await page.goto('/')
    await expect(page.getByTestId('resumen-semana').getByTestId('resumen-pnl')).toBeVisible({ timeout: 30_000 })
    const aviso = page.getByTestId('aviso-sin-precio')
    await expect(aviso).toHaveCount(1)
    await expect(aviso).toContainText(ACTIVO)
    await expect(aviso.getByRole('link', { name: 'Configurar precio' })).toHaveAttribute('href', '/settings?tab=assets')
  })
})
