import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// #728: node-postgres convertía DATE en un Date a medianoche local; con
// TZ=Europe/Madrid, 2024-03-10 salía como 2024-03-09T23:00Z. Ahora el DATE se
// lee como la cadena 'YYYY-MM-DD'.

let testDb: TestDatabase;
let cliente: typeof import('./client');
const tzOriginal = process.env.TZ;

beforeAll(async () => {
  vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
  process.env.TZ = 'Europe/Madrid';
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  cliente = await import('./client');
}, 30000);

afterAll(async () => {
  vi.unstubAllEnvs();
  await cliente.pool.end();
  await testDb.teardown();
  if (tzOriginal === undefined) delete process.env.TZ;
  else process.env.TZ = tzOriginal;
});

describe('lectura de columnas DATE (#728)', () => {
  it('con TZ=Europe/Madrid devuelve la cadena del día, no un Date', async () => {
    const { rows } = await cliente.db.query("SELECT DATE '2024-03-10' AS d, DATE '2024-10-27' AS e");
    expect(rows[0].d).toBe('2024-03-10');
    expect(rows[0].e).toBe('2024-10-27');
  });

  it('una agregación MIN/MAX sobre DATE conserva el día (first_sale)', async () => {
    const { rows } = await cliente.db.query(
      "SELECT MIN(d) AS primero, MAX(d) AS ultimo FROM (VALUES (DATE '2024-03-10'), (DATE '2024-03-31')) t(d)",
    );
    expect(rows[0].primero).toBe('2024-03-10');
    expect(rows[0].ultimo).toBe('2024-03-31');
  });

  it('no altera los timestamptz', async () => {
    const { rows } = await cliente.db.query("SELECT TIMESTAMPTZ '2024-03-10T12:00:00Z' AS t");
    expect(rows[0].t).toBeInstanceOf(Date);
  });
});

describe('consumidores reales con TZ=Europe/Madrid (#728)', () => {
  it('first_sale y last_sale de /api/fifo/realized-pnl llegan como YYYY-MM-DD', async () => {
    const w = await cliente.db.query(`INSERT INTO wallets (name, type) VALUES ('Wallet DATE test', 'hardware') RETURNING id`);
    const wid = w.rows[0].id;
    await cliente.db.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, wallet_id)
       VALUES ('BUY', '2024-01-01T00:00:00Z', 'BTC', 1, 1, 'EUR', 100, $1),
              ('SELL', '2024-02-01T00:00:00Z', 'BTC', 0.4, 0.4, 'EUR', 60, $1),
              ('SELL', '2024-03-10T12:00:00Z', 'BTC', 0.1, 0.1, 'EUR', 20, $1)`, [wid]);
    const { runFifoEngine } = await import('../modules/fifo/engine');
    await runFifoEngine();
    const { default: router } = await import('../routes/fifo/fifoAggregations');
    const app = express();
    app.use('/api/fifo', router);
    const res = await request(app).get('/api/fifo/realized-pnl');
    expect(res.status).toBe(200);
    const btc = res.body.byAsset.find((a: { asset: string }) => a.asset === 'BTC');
    expect(btc.first_sale).toBe('2024-02-01');
    expect(btc.last_sale).toBe('2024-03-10');
  });

  it('la precarga de precios (DATE(timestamp)) mantiene el día de la operación', async () => {
    const { rows } = await cliente.db.query(
      `SELECT DISTINCT cost_asset AS symbol, DATE(timestamp) AS date FROM transactions
       WHERE cost_asset = 'EUR' AND operation_type = 'SELL' ORDER BY date`);
    const dias = rows.map((r: { date: string }) => new Date(r.date).toISOString().slice(0, 10));
    expect(dias).toEqual(['2024-02-01', '2024-03-10']);
  });

  it('las fechas de recompra (opened_at::date) mantienen el día', async () => {
    const { rows } = await cliente.db.query(
      `SELECT DISTINCT opened_at::date AS fecha FROM fifo_lots ORDER BY fecha`);
    expect(rows.map((r: { fecha: string }) => r.fecha)).toEqual(['2024-01-01']);
  });
});
