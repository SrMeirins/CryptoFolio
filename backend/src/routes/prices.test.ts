import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createServer } from 'http';
import { WebSocket } from 'ws';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// getAllLivePrices() ya incluye los precios CoinGecko-only (refresco
// periódico en binance.ts) — este test fija su contenido para verificar que
// GET /live los devuelve tal cual, sin la lógica redundante que antes vivía
// aquí (fetch directo a CoinGecko, eliminada en este mismo turno).
const onPriceUpdateMock = vi.fn();
const offPriceUpdateMock = vi.fn();
const onOpen24UpdateMock = vi.fn();
const offOpen24UpdateMock = vi.fn();
const feedStatus = { lastTickAt: null as number | null, pairs: 0, binanceConnected: false };
vi.mock('../modules/prices/binance', () => ({
  getAllLivePrices: () => new Map([['BTC', 50000], ['EUR', 1], ['NFT', 0.0012]]),
  onPriceUpdate: onPriceUpdateMock,
  offPriceUpdate: offPriceUpdateMock,
  getAllOpen24Prices: () => new Map([['BTC', 49000], ['EUR', 1]]),
  onOpen24Update: onOpen24UpdateMock,
  offOpen24Update: offOpen24UpdateMock,
  getFeedStatus: () => feedStatus,
  getHistoricalPriceEur: vi.fn(),
  lookupHistoricalPriceEur: vi.fn(),
  lookupHistoricalPrice: vi.fn(),
}));

describe('GET /api/prices/live', () => {
  let testDb: TestDatabase;
  let app: import('express').Express;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    app = (await import('../app')).default;
  });

  afterAll(async () => {
    if (testDb) await testDb.teardown();
  });

  it('devuelve getAllLivePrices() tal cual, incluyendo activos CoinGecko-only', async () => {
    const res = await request(app).get('/api/prices/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ BTC: 50000, EUR: 1, NFT: 0.0012 });
  });
});

describe('GET /api/prices/historical — sin fuga de detalles internos', () => {
  let testDb: TestDatabase;
  let lookupHistoricalPrice: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    ({ lookupHistoricalPrice } = await import('../modules/prices/binance') as unknown as { lookupHistoricalPrice: ReturnType<typeof vi.fn> });
  });

  afterAll(async () => {
    if (testDb) await testDb.teardown();
  });

  it('un fallo interno devuelve un mensaje genérico, no (err as Error).message', async () => {
    const app = (await import('../app')).default;
    lookupHistoricalPrice.mockRejectedValueOnce(new Error('detalle interno sensible: timeout en Binance REST'));

    const res = await request(app).get('/api/prices/historical?asset=XRP&date=2025-04-09');

    expect(res.status).toBe(500);
    expect(res.body.error).toBe('Internal server error');
    expect(res.body.error).not.toContain('detalle interno sensible');
  });
});

describe('GET /api/prices/historical — validación de parámetros (#146)', () => {
  let testDb: TestDatabase;
  let app: import('express').Express;
  let lookupHistoricalPrice: ReturnType<typeof vi.fn>;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    app = (await import('../app')).default;
    ({ lookupHistoricalPrice } = await import('../modules/prices/binance') as unknown as { lookupHistoricalPrice: ReturnType<typeof vi.fn> });
  });

  afterAll(async () => {
    if (testDb) await testDb.teardown();
  });

  it.each([
    ['sin parámetros', ''],
    ['sin fecha', '?asset=XRP'],
    ['símbolo con caracteres no permitidos', '?asset=NO%20EXISTE!&date=2025-04-09'],
    ['símbolo demasiado largo', `?asset=${'A'.repeat(21)}&date=2025-04-09`],
    ['fecha con formato inválido', '?asset=XRP&date=09-04-2025'],
    ['fecha inexistente', '?asset=XRP&date=2025-02-30'],
    ['fecha futura', '?asset=XRP&date=2999-01-01'],
    ['parámetro repetido (array)', '?asset=XRP&asset=BTC&date=2025-04-09'],
  ])('400 con %s, sin consultar precios', async (_caso, query) => {
    lookupHistoricalPrice.mockClear();
    const res = await request(app).get(`/api/prices/historical${query}`);

    expect(res.status).toBe(400);
    expect(lookupHistoricalPrice).not.toHaveBeenCalled();
  });

  it('normaliza el símbolo a mayúsculas y consulta con la fecha en UTC', async () => {
    lookupHistoricalPrice.mockResolvedValueOnce({ price: 0.5, source: 'binance', date: '2025-04-09' });
    const res = await request(app).get('/api/prices/historical?asset=xrp&date=2025-04-09');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ asset: 'XRP', date: '2025-04-09', price_eur: 0.5, source: 'binance' });
    expect(lookupHistoricalPrice).toHaveBeenCalledWith('XRP', new Date('2025-04-09T00:00:00.000Z'));
  });
});

describe('GET /api/prices/historical: sin precio (#551)', () => {
  it('devuelve price_eur null y fuente null, nunca 0', async () => {
    const { lookupHistoricalPrice } = await import('../modules/prices/binance') as unknown as { lookupHistoricalPrice: ReturnType<typeof vi.fn> };
    lookupHistoricalPrice.mockResolvedValueOnce(null);
    const testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    const app = (await import('../app')).default;
    const res = await request(app).get('/api/prices/historical?asset=ZZZ&date=2025-04-09');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ asset: 'ZZZ', date: '2025-04-09', price_eur: null, source: null });
    await testDb.teardown();
  });
});

describe('setupPricesWebSocket — ciclo de vida del listener de precios', () => {
  it('al desconectar el cliente, se desuscribe el callback registrado con onPriceUpdate', async () => {
    const { setupPricesWebSocket } = await import('./prices');
    onPriceUpdateMock.mockClear();
    offPriceUpdateMock.mockClear();

    const httpServer = createServer();
    setupPricesWebSocket(httpServer);
    await new Promise<void>(resolve => httpServer.listen(0, resolve));
    const port = (httpServer.address() as { port: number }).port;

    const client = new WebSocket(`ws://127.0.0.1:${port}/ws/prices`);
    await new Promise<void>((resolve, reject) => {
      client.on('open', resolve);
      client.on('error', reject);
    });
    expect(onPriceUpdateMock).toHaveBeenCalledTimes(1);
    const registeredHandler = onPriceUpdateMock.mock.calls[0][0];

    client.close();
    await new Promise<void>(resolve => client.on('close', resolve));
    // onPriceUpdate es async respecto al cierre del socket (evento 'close'
    // del servidor WS) — se da margen antes de comprobar la desuscripción.
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(offPriceUpdateMock).toHaveBeenCalledWith(registeredHandler);
    httpServer.close();
  });
});

describe('setupPricesWebSocket — canal open24 (#147)', () => {
  it('al conectar envía el snapshot de precios y de apertura 24h, y al desconectar se desuscribe de ambos', async () => {
    const { setupPricesWebSocket } = await import('./prices');
    onOpen24UpdateMock.mockClear();
    offOpen24UpdateMock.mockClear();

    const httpServer = createServer();
    setupPricesWebSocket(httpServer);
    await new Promise<void>(resolve => httpServer.listen(0, resolve));
    const port = (httpServer.address() as { port: number }).port;

    const client = new WebSocket(`ws://127.0.0.1:${port}/ws/prices`);
    const received: Array<{ type: string; payload: Record<string, number> }> = [];
    client.on('message', d => received.push(JSON.parse(d.toString())));
    await new Promise<void>((resolve, reject) => { client.on('open', resolve); client.on('error', reject); });
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(received.map(m => m.type)).toEqual(['prices', 'open24', 'status']);
    expect(received[1].payload).toEqual({ BTC: 49000, EUR: 1 });

    // Un cambio difundido por el canal open24 llega al cliente con su tipo.
    const open24Handler = onOpen24UpdateMock.mock.calls[0][0];
    open24Handler(new Map([['BTC', 49500]]));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(received[3]).toEqual({ type: 'open24', payload: { BTC: 49500 } });

    client.close();
    await new Promise<void>(resolve => client.on('close', resolve));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(offOpen24UpdateMock).toHaveBeenCalledWith(open24Handler);
    httpServer.close();
  });
});

describe('setupPricesWebSocket — estado del feed (#194)', () => {
  async function connect() {
    const { setupPricesWebSocket } = await import('./prices');
    const httpServer = createServer();
    setupPricesWebSocket(httpServer);
    await new Promise<void>(resolve => httpServer.listen(0, resolve));
    const port = (httpServer.address() as { port: number }).port;
    const client = new WebSocket(`ws://127.0.0.1:${port}/ws/prices`);
    const status: Array<{ feedAgeMs: number | null; pairs: number; binanceConnected: boolean }> = [];
    client.on('message', d => { const m = JSON.parse(d.toString()); if (m.type === 'status') status.push(m.payload); });
    await new Promise<void>((resolve, reject) => { client.on('open', resolve); client.on('error', reject); });
    await new Promise(resolve => setTimeout(resolve, 50));
    const close = async () => { client.close(); await new Promise(r => setTimeout(r, 20)); httpServer.close(); };
    return { status, close };
  }

  it('sin datos del feed todavía, informa feedAgeMs nulo', async () => {
    Object.assign(feedStatus, { lastTickAt: null, pairs: 0, binanceConnected: false });
    const { status, close } = await connect();
    expect(status).toEqual([{ feedAgeMs: null, pairs: 0, binanceConnected: false }]);
    await close();
  });

  it('informa la antigüedad del último dato del feed', async () => {
    feedStatus.lastTickAt = Date.now() - 90_000;
    const { status, close } = await connect();
    expect(status[0].feedAgeMs).toBeGreaterThanOrEqual(90_000);
    expect(status[0].feedAgeMs).toBeLessThan(95_000);
    await close();
  });

  it('incluye los pares suscritos y si Binance está conectado (#200)', async () => {
    Object.assign(feedStatus, { lastTickAt: Date.now(), pairs: 36, binanceConnected: true });
    const { status, close } = await connect();
    expect(status[0]).toMatchObject({ pairs: 36, binanceConnected: true });
    await close();
  });
});
