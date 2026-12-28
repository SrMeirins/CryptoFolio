import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// P&L diario de extremo a extremo (#165): transacciones de prueba procesadas
// por el motor FIFO real, cierres sembrados en price_close_daily (Madrid) y sin red.
vi.mock('../prices/binance', () => ({
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(1)),
}));
// Precios en vivo controlables por test (vacíos por defecto).
const livePrices = new Map<string, number>();
vi.mock('../prices/liveFeed', () => ({
  getAllLivePrices: () => livePrices,
}));
// Sin import estático de closePrices: cargaría db/client antes de que beforeAll
// fije DATABASE_URL y el pool quedaría contra la base del entorno, no la de prueba.
const prefetchMock = vi.hoisted(() => vi.fn(async (): Promise<{ fuenteCaida: boolean }> => ({ fuenteCaida: false })));
vi.mock('../prices/closePrices', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prices/closePrices')>()),
  prefetchCloseRange: prefetchMock,
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('../fifo/engine')['runFifoEngine'];
let getDailyPnl: typeof import('./pnlService')['getDailyPnl'];
let waitForPrefetch: typeof import('./pnlService')['waitForPrefetch'];
let olvidarSinCotizacion: typeof import('./pnlService')['olvidarSinCotizacion'];
let spot: string;
let external: string;

async function tx(operation_type: string, timestamp: string, asset: string, amount: number,
  extra: Partial<{ cost_asset: string | null; cost_amount: number | null; destination_wallet_id: string | null }> = {}) {
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, wallet_id, destination_wallet_id, account)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8, $9, 'Spot')`,
    [randomUUID(), operation_type, timestamp, asset, amount, extra.cost_asset ?? null, extra.cost_amount ?? null, spot, extra.destination_wallet_id ?? null],
  );
}

async function closes(asset: string, prices: Record<string, number>) {
  for (const [day, price] of Object.entries(prices)) {
    await db.query(
      `INSERT INTO price_close_daily (asset, timezone, close_date, price_eur, source) VALUES ($1, 'Europe/Madrid', $2, $3, 'binance_1h')`,
      [asset, day, price],
    );
  }
}

async function reset() {
  await db.query('DELETE FROM fifo_lot_consumptions');
  await db.query('DELETE FROM fifo_lots');
  await db.query('DELETE FROM transactions');
  await db.query('DELETE FROM price_close_daily');
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const client = await import('../../db/client');
  db = client.db;
  pool = client.pool;
  ({ runFifoEngine } = await import('../fifo/engine'));
  ({ getDailyPnl, waitForPrefetch, olvidarSinCotizacion } = await import('./pnlService'));
  spot = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  external = (await db.query(`SELECT id FROM wallets WHERE name = 'Wallets externas'`)).rows[0].id;
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

describe('getDailyPnl — flujos de capital y rendimiento', () => {
  const byDate = (r: Awaited<ReturnType<typeof getDailyPnl>>) => Object.fromEntries(r.days.map(d => [d.date, d]));

  it('cada caso se refleja como se espera, día a día', async () => {
    await reset();
    await tx('DEPOSIT_FIAT', '2026-01-10T10:00:00Z', 'EUR', 1000);                                       // entrada de capital
    await tx('BUY', '2026-01-10T12:00:00Z', 'XRP', 500, { cost_asset: 'EUR', cost_amount: 500 });          // compra: neutra
    await tx('WITHDRAW', '2026-01-12T09:00:00Z', 'XRP', 200, { destination_wallet_id: external });         // a wallet propia
    await tx('WITHDRAW_FIAT', '2026-01-13T10:00:00Z', 'EUR', 300);                                        // salida de capital
    await tx('LOST', '2026-01-14T10:00:00Z', 'XRP', 100);                                                 // pérdida real
    await tx('GIFT_SENT', '2026-01-15T10:00:00Z', 'XRP', 50);                                             // salida de capital
    await tx('MARGIN_BORROW', '2026-01-16T10:00:00Z', 'USDT', 100);                                       // préstamo
    await tx('MARGIN_REPAY', '2026-01-17T10:00:00Z', 'USDT', 100);                                        // devolución
    const fifo = await runFifoEngine();
    expect(fifo.errors).toEqual([]);

    await closes('XRP', {
      '2026-01-09': 1, '2026-01-10': 1, '2026-01-11': 1.1, '2026-01-12': 1.1, '2026-01-13': 1,
      '2026-01-14': 1, '2026-01-15': 1, '2026-01-16': 1, '2026-01-17': 1,
    });
    await closes('USDT', { '2026-01-15': 0.9, '2026-01-16': 0.9, '2026-01-17': 0.9 });

    const r = await getDailyPnl({ from: '2026-01-10', to: '2026-01-17' });
    const d = byDate(r);

    expect(r.refreshing).toBe(false);
    expect(d['2026-01-10']).toMatchObject({ value: 1000, inflow: 1000, pnl: 0 });   // depósito + compra
    expect(d['2026-01-11']).toMatchObject({ value: 1050, pnl: 50, pct: 5 });       // XRP +10 %
    expect(d['2026-01-12']).toMatchObject({ value: 1050, pnl: 0 });                // transferencia propia: sin flujo ni duplicado
    expect(d['2026-01-13']).toMatchObject({ value: 700, outflow: 300, pnl: -50 });  // retirada EUR + XRP −10 %
    expect(d['2026-01-14']).toMatchObject({ value: 600, pnl: -100 });              // LOST resta del P&L
    expect(d['2026-01-15']).toMatchObject({ value: 550, outflow: 50, pnl: 0 });     // regalo: salida, no pérdida
    // Entradas y salidas de capital propio por separado, sin el margen (#214).
    expect(d['2026-01-10']).toMatchObject({ capitalIn: 1000, capitalOut: 0 });
    expect(d['2026-01-13']).toMatchObject({ capitalIn: 0, capitalOut: 300 });
    expect(d['2026-01-16']).toMatchObject({ capitalIn: 0, capitalOut: 0 });          // préstamo de margen
    expect(d['2026-01-16']).toMatchObject({ value: 640, inflow: 90, pnl: 0 });      // préstamo: no es ganancia
    expect(d['2026-01-17']).toMatchObject({ value: 550, outflow: 90, pnl: 0 });     // devolución: no es pérdida
    expect(r.totalPnl).toBe(-100);
    expect(r.days.every(x => x.complete)).toBe(true);
  });

  it('el interés de un préstamo de margen es pérdida, no salida de capital (#185)', async () => {
    await reset();
    await tx('DEPOSIT_CRYPTO', '2026-06-01T09:00:00Z', 'USDT', 50);   // capital propio
    await tx('MARGIN_BORROW', '2026-06-01T10:00:00Z', 'USDT', 100);   // préstamo
    await tx('MARGIN_REPAY', '2026-06-02T10:00:00Z', 'USDT', 101);    // principal 100 + interés 1
    const fifo = await runFifoEngine();
    expect(fifo.errors).toEqual([]);
    await closes('USDT', { '2026-05-31': 0.9, '2026-06-01': 0.9, '2026-06-02': 0.9 });

    const r = await getDailyPnl({ from: '2026-06-01', to: '2026-06-02' });
    const d = byDate(r);
    expect(d['2026-06-01']).toMatchObject({ value: 135, inflow: 135, pnl: 0 });
    // Solo el principal (100 USDT = 90 €) sale como flujo; el interés (0,90 €) es pérdida.
    expect(d['2026-06-02']).toMatchObject({ value: 44.1, outflow: 90, pnl: -0.9 });
  });

  it('las tenencias anteriores a una transferencia no se cuentan dos veces', async () => {
    await reset();
    await tx('DEPOSIT_FIAT', '2026-02-01T10:00:00Z', 'EUR', 100);
    await tx('BUY', '2026-02-01T11:00:00Z', 'XRP', 100, { cost_asset: 'EUR', cost_amount: 100 });
    await tx('WITHDRAW', '2026-02-05T10:00:00Z', 'XRP', 100, { destination_wallet_id: external });
    await runFifoEngine();
    await closes('XRP', { '2026-02-01': 1, '2026-02-02': 1, '2026-02-03': 1, '2026-02-04': 1, '2026-02-05': 1 });

    const r = await getDailyPnl({ from: '2026-02-02', to: '2026-02-05' });
    expect(r.days.map(x => x.value)).toEqual([100, 100, 100, 100]);
  });

  it('los flujos se asignan al día local de Madrid, también con cambio de horario', async () => {
    await reset();
    await tx('DEPOSIT_FIAT', '2026-03-28T22:30:00Z', 'EUR', 10);  // 23:30 del 28 en Madrid (CET)
    await tx('DEPOSIT_FIAT', '2026-03-29T22:30:00Z', 'EUR', 20);  // 00:30 del 30 en Madrid (CEST)
    await runFifoEngine();

    const r = await getDailyPnl({ from: '2026-03-28', to: '2026-03-30' });
    expect(r.days.map(x => [x.date, x.inflow])).toEqual([['2026-03-28', 10], ['2026-03-29', 0], ['2026-03-30', 20]]);
  });

  it('depósitos con tarjeta OCBS cuentan como entrada y la venta de EUR resta del saldo', async () => {
    await reset();
    await db.query(
      `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, wallet_id, account, notes)
       VALUES ($1, 'DEPOSIT_FIAT', '2026-05-01T10:00:00Z', 'EUR', 100, 100, $2, 'Spot', 'Deposit Fiat OCBS')`,
      [randomUUID(), spot],
    );
    await tx('BUY', '2026-05-01T10:00:01Z', 'XRP', 100, { cost_asset: 'EUR', cost_amount: 100 });   // gasta los 100 €
    await tx('DEPOSIT_FIAT', '2026-05-02T10:00:00Z', 'EUR', 50);
    await tx('SELL', '2026-05-02T11:00:00Z', 'EUR', 50, { cost_asset: 'XRP', cost_amount: 50 });     // 50 € → 50 XRP
    await runFifoEngine();
    await closes('XRP', { '2026-04-30': 1, '2026-05-01': 1, '2026-05-02': 1 });

    const r = await getDailyPnl({ from: '2026-05-01', to: '2026-05-02' });
    expect(r.days.map(x => [x.date, x.value, x.inflow, x.pnl])).toEqual([
      ['2026-05-01', 100, 100, 0],   // depósito OCBS + compra: sin P&L
      ['2026-05-02', 150, 50, 0],    // depósito + EUR→XRP: el saldo EUR vuelve a 0
    ]);
  });

  it('en USD valora con el cierre de USDT de cada día y el P&L cumple la misma identidad', async () => {
    await reset();
    await tx('DEPOSIT_FIAT', '2026-06-01T10:00:00Z', 'EUR', 100);
    await tx('BUY', '2026-06-01T11:00:00Z', 'XRP', 100, { cost_asset: 'EUR', cost_amount: 100 });
    await runFifoEngine();
    await closes('XRP', { '2026-05-31': 1, '2026-06-01': 1, '2026-06-02': 1.1 });
    await closes('USDT', { '2026-05-31': 0.8, '2026-06-01': 0.8, '2026-06-02': 0.5 }); // 1,25 $/€ y luego 2 $/€

    const r = await getDailyPnl({ from: '2026-06-01', to: '2026-06-02', currency: 'USD' });
    expect(r.currency).toBe('USD');
    expect(r.days.map(x => [x.date, x.value, x.inflow])).toEqual([['2026-06-01', 125, 125], ['2026-06-02', 220, 0]]);
    expect(r.days[1].pnl).toBe(95);   // 220 − 125: incluye el efecto divisa
    const inflow = r.days.reduce((s, x) => s + x.inflow, 0);
    expect(r.totalPnl).toBeCloseTo(r.days[1].value - inflow, 6);
  });

  it('si faltan cierres, marca los días incompletos y la precarga', async () => {
    await reset();
    await tx('DEPOSIT_FIAT', '2026-04-01T10:00:00Z', 'EUR', 100);
    await tx('BUY', '2026-04-01T11:00:00Z', 'XRP', 100, { cost_asset: 'EUR', cost_amount: 100 });
    await runFifoEngine();
    await closes('XRP', { '2026-04-01': 1 });

    const r = await getDailyPnl({ from: '2026-04-01', to: '2026-04-02' });
    expect(r.refreshing).toBe(true);
    expect(r.days.map(x => x.complete)).toEqual([true, false]);
  });

  it('sin el cierre de ayer no da P&L de hoy y expone el progreso (#334)', async () => {
    await reset();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-02T10:00:00Z'));
    try {
      await tx('DEPOSIT_FIAT', '2026-07-30T09:00:00Z', 'EUR', 200);
      await tx('BUY', '2026-07-30T10:00:00Z', 'XRP', 100, { cost_asset: 'EUR', cost_amount: 100 });
      await tx('BUY', '2026-07-30T11:00:00Z', 'ADA', 100, { cost_asset: 'EUR', cost_amount: 100 });
      await runFifoEngine();
      // XRP tiene todos sus cierres; ADA aún no (se está descargando).
      await closes('XRP', { '2026-07-29': 1, '2026-07-30': 1, '2026-07-31': 1, '2026-08-01': 1 });
      livePrices.set('XRP', 1); livePrices.set('ADA', 1);

      const r = await getDailyPnl({ from: '2026-07-30' });
      expect(r.refreshing).toBe(true);
      expect(r.today).toBeNull();
      expect(r.progreso).toEqual({ listos: 1, total: 2 });

      await closes('ADA', { '2026-07-29': 1, '2026-07-30': 1, '2026-07-31': 1, '2026-08-01': 1 });
      const completo = await getDailyPnl({ from: '2026-07-30' });
      expect(completo.refreshing).toBe(false);
      expect(completo.today).not.toBeNull();
      expect(completo.progreso).toEqual({ listos: 2, total: 2 });

      const { estadoPreparacion } = await import('./pnlService');
      expect(await estadoPreparacion()).toEqual({ completo: true, progreso: { listos: 2, total: 2 } });
    } finally {
      livePrices.clear();
      vi.useRealTimers();
    }
  });

  it('incluye la base del día en curso para recalcularlo en vivo en el cliente (#213)', async () => {
    await reset();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-02T10:00:00Z'));   // 12:00 en Madrid
    try {
      await tx('DEPOSIT_FIAT', '2026-07-01T09:00:00Z', 'EUR', 100);
      await tx('BUY', '2026-07-01T10:00:00Z', 'WBTC', 1, { cost_asset: 'EUR', cost_amount: 100 });  // alias de BTC
      await tx('DEPOSIT_FIAT', '2026-07-02T08:00:00Z', 'EUR', 50);                                  // flujo de hoy
      await runFifoEngine();
      await closes('BTC', { '2026-06-30': 100, '2026-07-01': 100 });
      livePrices.set('BTC', 120);

      const r = await getDailyPnl({ from: '2026-07-01' });
      expect(r.to).toBe('2026-07-02');
      expect(r.today).toEqual({
        date: '2026-07-02',
        previousValue: 100,
        holdings: { BTC: 1, EUR: 50 },
        flows: [{ asset: 'EUR', quantity: 50 }],
        pricesEur: { BTC: 120 },
      });
      // El día de hoy de la respuesta usa la misma fórmula: 170 − 100 − 50 = 20.
      expect(r.days.at(-1)).toMatchObject({ date: '2026-07-02', value: 170, inflow: 50, pnl: 20, live: true });

      // Sin hoy en el rango, no hay base en vivo.
      expect((await getDailyPnl({ from: '2026-07-01', to: '2026-07-01' })).today).toBeNull();
    } finally {
      livePrices.clear();
      vi.useRealTimers();
    }
  });
});

describe('getDailyPnl — coste y EUR neto de cada día (#507)', () => {
  const byDate = (r: Awaited<ReturnType<typeof getDailyPnl>>) => Object.fromEntries(r.days.map(d => [d.date, d]));

  it('coste de lo abierto al cierre y depósitos menos retiradas a banco acumulados', async () => {
    await reset();
    await tx('DEPOSIT_FIAT', '2026-02-01T10:00:00Z', 'EUR', 1000);
    await tx('BUY', '2026-02-01T12:00:00Z', 'XRP', 400, { cost_asset: 'EUR', cost_amount: 400 });
    await tx('BUY', '2026-02-02T12:00:00Z', 'XRP', 100, { cost_asset: 'EUR', cost_amount: 200 });
    // Traspaso a otra wallet: el lote destino conserva la fecha de compra, pero el coste total no cambia.
    await tx('WITHDRAW', '2026-02-03T09:00:00Z', 'XRP', 300, { destination_wallet_id: external });
    // Venta del primer lote (FIFO): el coste baja lo consumido.
    await tx('SELL', '2026-02-04T10:00:00Z', 'XRP', 50, { cost_asset: 'EUR', cost_amount: 60 });
    await tx('WITHDRAW_FIAT', '2026-02-05T10:00:00Z', 'EUR', 250);
    await closes('XRP', { '2026-01-31': 1, '2026-02-01': 1, '2026-02-02': 1, '2026-02-03': 1, '2026-02-04': 1, '2026-02-05': 1 });
    await runFifoEngine();

    const d = byDate(await getDailyPnl({ from: '2026-02-01', to: '2026-02-05' }));
    expect(['2026-02-01', '2026-02-02', '2026-02-03', '2026-02-04', '2026-02-05'].map(k => d[k].cost)).toEqual([400, 600, 600, 550, 550]);
    expect(['2026-02-01', '2026-02-02', '2026-02-03', '2026-02-04', '2026-02-05'].map(k => d[k].eurNet)).toEqual([1000, 1000, 1000, 1000, 750]);
    // El último día coincide con el coste de los lotes abiertos (la tarjeta Coste).
    const abiertos = parseFloat((await db.query(`SELECT COALESCE(SUM(cost_basis_eur), 0) AS c FROM fifo_lots WHERE is_closed = FALSE AND quantity_remaining > 0`)).rows[0].c);
    expect(d['2026-02-05'].cost).toBeCloseTo(abiertos, 2);
  });
});

describe('getDailyPnl — activo sin ninguna cotización (#838)', () => {
  const RANGO = { from: '2026-04-01', to: '2026-04-03' };

  async function sembrar() {
    await reset();
    olvidarSinCotizacion();
    await tx('DEPOSIT_FIAT', '2026-04-01T10:00:00Z', 'EUR', 200);
    await tx('BUY', '2026-04-01T11:00:00Z', 'XRP', 100, { cost_asset: 'EUR', cost_amount: 100 });
    await tx('STAKING_REWARD', '2026-04-01T12:00:00Z', 'SINCOT', 5);
    await runFifoEngine();
    await closes('XRP', { '2026-03-31': 1, '2026-04-01': 1, '2026-04-02': 1, '2026-04-03': 1 });
  }

  it('tras intentar descargarla y responder las fuentes sin datos, el día se da por preparado y se señala el activo', async () => {
    await sembrar();
    // Primera consulta: aún no se ha intentado la descarga de SINCOT.
    const antes = await getDailyPnl(RANGO);
    expect(antes.refreshing).toBe(true);
    expect(antes.sinPrecio).toEqual([]);
    await waitForPrefetch();

    const despues = await getDailyPnl(RANGO);
    expect(despues.refreshing).toBe(false);
    expect(despues.progreso).toEqual({ listos: 2, total: 2 });
    expect(despues.days.map(d => d.complete)).toEqual([true, true, true]);
    expect(despues.sinPrecio).toEqual(['SINCOT']);
    expect(despues.days[0].value).toBe(200); // 100 € en efectivo + 100 XRP; SINCOT vale 0 €
  });

  it('con un proveedor caído (el intento falla o avisa de fuente caída) no se da por sin precio: sigue pendiente', async () => {
    await sembrar();
    prefetchMock.mockResolvedValueOnce({ fuenteCaida: true });
    await getDailyPnl(RANGO);
    await waitForPrefetch();
    const caida = await getDailyPnl(RANGO);
    expect(caida.refreshing).toBe(true);
    expect(caida.sinPrecio).toEqual([]);

    olvidarSinCotizacion();
    prefetchMock.mockRejectedValueOnce(new Error('Binance klines HTTP 503'));
    await getDailyPnl(RANGO);
    await waitForPrefetch();
    const error = await getDailyPnl(RANGO);
    expect(error.refreshing).toBe(true);
    expect(error.sinPrecio).toEqual([]);
  });

  it('tras 30 min se vuelve a intentar y el cierre que aparece entra en la caché', async () => {
    await sembrar();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-28T10:00:00Z'));
    try {
      await getDailyPnl(RANGO);
      await waitForPrefetch();
      expect((await getDailyPnl(RANGO)).refreshing).toBe(false);

      vi.setSystemTime(new Date('2026-12-28T10:31:00Z'));
      const caducada = await getDailyPnl(RANGO);
      expect(caducada.refreshing).toBe(true);
      expect(caducada.sinPrecio).toEqual([]);

      await closes('SINCOT', { '2026-03-31': 2, '2026-04-01': 2, '2026-04-02': 2, '2026-04-03': 2 });
      const conPrecio = await getDailyPnl(RANGO);
      expect(conPrecio.refreshing).toBe(false);
      expect(conPrecio.sinPrecio).toEqual([]);
      expect(conPrecio.days[0].value).toBe(210); // 100 € + 100 XRP + 5 SINCOT a 2 €
    } finally {
      vi.useRealTimers();
    }
  });

  it('la marca solo vale para el rango intentado: un día fuera de él se vuelve a intentar', async () => {
    await sembrar();
    await getDailyPnl(RANGO);
    await waitForPrefetch();
    expect((await getDailyPnl(RANGO)).refreshing).toBe(false);

    const otro = await getDailyPnl({ from: '2026-04-01', to: '2026-04-06' });
    expect(otro.refreshing).toBe(true);
  });

  it('un activo con cierres parciales sigue pendiente: no es un activo sin cotización', async () => {
    await reset();
    olvidarSinCotizacion();
    await tx('DEPOSIT_FIAT', '2026-04-01T10:00:00Z', 'EUR', 100);
    await tx('BUY', '2026-04-01T11:00:00Z', 'XRP', 100, { cost_asset: 'EUR', cost_amount: 100 });
    await runFifoEngine();
    await closes('XRP', { '2026-03-31': 1, '2026-04-01': 1 });

    await getDailyPnl(RANGO);
    await waitForPrefetch();
    const r = await getDailyPnl(RANGO);
    expect(r.refreshing).toBe(true);
    expect(r.sinPrecio).toEqual([]);
  });
});

describe('getDailyPnl — cierres marcados sin precio (#838)', () => {
  it('un activo en cartera con la marca -1 se señala como sin precio', async () => {
    await reset();
    olvidarSinCotizacion();
    await tx('STAKING_REWARD', '2026-04-01T12:00:00Z', 'SINCOT', 5);
    await runFifoEngine();
    for (const d of ['2026-03-31', '2026-04-01', '2026-04-02']) {
      await db.query(
        `INSERT INTO price_close_daily (asset, timezone, close_date, price_eur, source) VALUES ('SINCOT', 'Europe/Madrid', $1, -1, 'none')`, [d]);
    }
    const r = await getDailyPnl({ from: '2026-04-01', to: '2026-04-02' });
    expect(r.refreshing).toBe(false);
    expect(r.sinPrecio).toEqual(['SINCOT']);
  });
});
