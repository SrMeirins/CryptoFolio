import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Catálogo de CoinGecko en «Nueva operación» (#677): la búsqueda valida la
// entrada antes de consultar al proveedor y no escribe nada en la base de datos;
// el activo elegido se registra solo al guardar la operación. Datos sintéticos.

vi.mock('../modules/prices/binance', async (original) => ({
  ...(await original<typeof import('../modules/prices/binance')>()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(0.5)),
  lookupHistoricalPriceEur: vi.fn(() => Promise.resolve(0.5)),
}));

process.env.COINGECKO_MIN_INTERVAL_MS = '0';
process.env.COINGECKO_BASE_URL = 'https://proveedor.test/api/v3';

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
let walletId: string;
const fetchMock = vi.fn(async (url: string) => ({
  ok: true, status: 200, headers: new Headers(),
  json: async () => (url.includes('/history')
    ? { market_data: { current_price: { eur: 0.25 } } }
    : { coins: [{ id: 'moneda-nueva', symbol: 'mnv', name: 'Moneda Nueva', market_cap_rank: 900 }] }),
}) as unknown as Response);

async function cuentas() {
  const r = await pool.query(`SELECT (SELECT COUNT(*) FROM asset_metadata) AS a, (SELECT COUNT(*) FROM price_cache) AS p, (SELECT COUNT(*) FROM transactions) AS t`);
  return r.rows[0];
}

describe('GET /api/prices/catalogo (#677)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet catálogo', 'hardware') RETURNING id`)).rows[0].id;
    vi.stubGlobal('fetch', fetchMock);
    app = (await import('../app')).default;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    // El recálculo en segundo plano de las altas sigue usando la base: se espera antes de cerrarla.
    await (await import('../modules/fifo/recalculo')).recalculosTerminados();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('devuelve símbolo, nombre e identificador sin escribir nada', async () => {
    const antes = await cuentas();
    const res = await request(app).get('/api/prices/catalogo').query({ q: 'moneda' });
    expect(res.status).toBe(200);
    expect(res.body.resultados).toEqual([{ id: 'moneda-nueva', symbol: 'MNV', name: 'Moneda Nueva', rank: 900 }]);
    expect(await cuentas()).toEqual(antes);
  });

  it.each([[''], ['<img src=x>'], ['a'.repeat(41)]])('rechaza «%s» con 400 sin consultar al proveedor', async (q) => {
    fetchMock.mockClear();
    const res = await request(app).get('/api/prices/catalogo').query({ q });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('el precio del día de un activo del catálogo se busca por su id y no se guarda', async () => {
    const antes = await cuentas();
    const res = await request(app).get('/api/prices/historical').query({ asset: 'MNV', date: '2024-05-01', coingeckoId: 'moneda-nueva' });
    expect(res.body).toMatchObject({ price_eur: 0.25, source: 'coingecko' });
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('/coins/moneda-nueva/history?date=01-05-2024');
    expect(await cuentas()).toEqual(antes);
  });

  it('rechaza un identificador de CoinGecko no válido', async () => {
    const res = await request(app).get('/api/prices/historical').query({ asset: 'MNV', date: '2024-05-01', coingeckoId: '../secreto' });
    expect(res.status).toBe(400);
  });

  const compra = { operationType: 'BUY_FIAT', asset: 'MNV', amount: 100, costAsset: 'EUR', costAmount: 25, timestamp: '2024-05-01T10:00:00.000Z', activoCatalogo: { id: 'moneda-nueva', name: 'Moneda Nueva' } };

  it('la vista previa con un activo del catálogo no lo registra', async () => {
    await request(app).post('/api/transactions/manual/preview').send({ ...compra, wallet_id: walletId });
    const r = await pool.query(`SELECT 1 FROM asset_metadata WHERE symbol = 'MNV'`);
    expect(r.rows).toHaveLength(0);
  });

  it('al guardar, el activo del catálogo se registra con su identificador', async () => {
    const res = await request(app).post('/api/transactions/manual').send({ ...compra, wallet_id: walletId });
    expect(res.status).toBe(200);
    const r = await pool.query(`SELECT name, coingecko_id FROM asset_metadata WHERE symbol = 'MNV'`);
    expect(r.rows[0]).toEqual({ name: 'Moneda Nueva', coingecko_id: 'moneda-nueva' });
  });

  it('al guardar, un activo del catálogo con identificador no válido se rechaza', async () => {
    const res = await request(app).post('/api/transactions/manual').send({ ...compra, wallet_id: walletId, activoCatalogo: { id: 'Moneda Nueva!', name: 'x' } });
    expect(res.status).toBe(400);
  });

  // Símbolo ya registrado con otro id de CoinGecko (#677).
  it('al guardar responde 409 y no toca el activo existente', async () => {
    await pool.query(`INSERT INTO asset_metadata (symbol, name, coingecko_id) VALUES ('DUPX', 'Otra moneda', 'otra-moneda') ON CONFLICT DO NOTHING`);
    const res = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY_FIAT', asset: 'DUPX', amount: 1, costAsset: 'EUR', costAmount: 1, timestamp: '2024-05-01T10:00:00.000Z',
      wallet_id: walletId, activoCatalogo: { id: 'moneda-duplicada', name: 'Moneda duplicada' },
    });
    expect(res.status).toBe(409);
    const r = await pool.query(`SELECT coingecko_id FROM asset_metadata WHERE symbol = 'DUPX'`);
    expect(r.rows[0].coingecko_id).toBe('otra-moneda');
    const n = await pool.query(`SELECT COUNT(*)::int AS n FROM transactions WHERE asset = 'DUPX'`);
    expect(n.rows[0].n).toBe(0);
  });
});
