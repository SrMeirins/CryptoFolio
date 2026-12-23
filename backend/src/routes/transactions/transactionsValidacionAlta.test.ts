import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Validación del alta manual (#720): fecha entre 2009 y hoy y activo dentro del
// catálogo; una venta sin saldo se guarda (la avisa el motor, #709).
const { lookup } = vi.hoisted(() => ({ lookup: vi.fn(() => Promise.resolve(100)) }));
vi.mock('../../modules/prices/binance', () => ({
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
  lookupHistoricalPriceEur: lookup,
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
}));

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
let walletId: string;
let recalculo: typeof import('../../modules/fifo/recalculo');

const compra = (extra: Record<string, unknown> = {}) => ({
  operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 1, timestamp: '2024-01-01T00:00:00.000Z', wallet_id: walletId, ...extra,
});
const total = async () => (await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n as number;

describe('routes/transactions: validación del alta manual (#720)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet validacion', 'hardware') RETURNING id`)).rows[0].id;
    // BTC es un activo conocido por la app.
    await pool.query(`INSERT INTO asset_metadata (symbol, name) VALUES ('BTC', 'Bitcoin') ON CONFLICT DO NOTHING`);
    recalculo = await import('../../modules/fifo/recalculo');
    const { default: router } = await import('./transactionsWrite');
    const { default: preview } = await import('./transactionsPreview');
    app = express();
    app.use(express.json());
    app.use('/api/transactions', router);
    app.use('/api/transactions', preview);
  });

  afterAll(async () => {
    await recalculo.recalculosTerminados();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('rechaza el 2008-12-31 y acepta el 2009-01-01', async () => {
    const antes = await request(app).post('/api/transactions/manual').send(compra({ timestamp: '2008-12-31T23:59:59.000Z' }));
    expect(antes.status).toBe(400);
    expect(antes.body.error).toMatch(/anterior al 1 de enero de 2009/);
    expect(await total()).toBe(0);
    const desde = await request(app).post('/api/transactions/manual').send(compra({ timestamp: '2009-01-01T00:00:00.000Z' }));
    expect(desde.status).toBe(200);
  });

  it('rechaza un día que no existe (2024-02-31, 2023-02-29) y acepta el 2024-02-29', async () => {
    for (const timestamp of ['2024-02-31T10:00:00.000Z', '2023-02-29T10:00:00Z', '2024-04-31']) {
      const res = await request(app).post('/api/transactions/manual').send(compra({ timestamp }));
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/ese día no existe/);
    }
    const bisiesto = await request(app).post('/api/transactions/manual').send(compra({ timestamp: '2024-02-29T10:00:00.000Z' }));
    expect(bisiesto.status).toBe(200);
  });

  it('rechaza una fecha futura', async () => {
    const futura = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const res = await request(app).post('/api/transactions/manual').send(compra({ timestamp: futura }));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/futura/);
  });

  it('rechaza un activo desconocido y no lo guarda', async () => {
    const antes = await total();
    const res = await request(app).post('/api/transactions/manual').send(compra({ asset: 'INVENTADO' }));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/INVENTADO no está en el catálogo/);
    expect(await total()).toBe(antes);
  });

  it('rechaza un activo de coste o de comisión desconocido', async () => {
    const coste = await request(app).post('/api/transactions/manual').send(compra({ operationType: 'BUY_CRYPTO', costAsset: 'FALSO', costAmount: 1 }));
    expect(coste.status).toBe(400);
    const comision = await request(app).post('/api/transactions/manual').send(compra({ feeAsset: 'FALSO2', feeAmount: 1 }));
    expect(comision.status).toBe(400);
  });

  it('acepta un activo conocido y uno nuevo dado de alta con activoCatalogo', async () => {
    const conocido = await request(app).post('/api/transactions/manual').send(compra());
    expect(conocido.status).toBe(200);
    const nuevo = await request(app).post('/api/transactions/manual')
      .send(compra({ asset: 'NUEVAX', activoCatalogo: { id: 'nueva-x', name: 'Nueva X' }, pricePerUnit: 1 }));
    expect(nuevo.status).toBe(200);
  });

  it('una venta sin saldo se guarda y deja el aviso persistente de lotes insuficientes (#709)', async () => {
    const res = await request(app).post('/api/transactions/manual').send({
      operationType: 'SELL', asset: 'BTC', amount: 99, wallet_id: walletId, timestamp: '2024-02-01T00:00:00.000Z', pricePerUnit: 100,
    });
    expect(res.status).toBe(200);
    await recalculo.recalculosTerminados();
    const { avisosDeficit } = await import('../../modules/fifo/avisoDeficit');
    const avisos = await avisosDeficit();
    expect(avisos).toHaveLength(1);
    expect(avisos[0].message).toMatch(/BTC/);
  });

  it('PUT aplica la misma validación', async () => {
    const id = (await pool.query(`SELECT id FROM transactions WHERE asset = 'BTC' LIMIT 1`)).rows[0].id;
    const res = await request(app).put(`/api/transactions/${id}`).send(compra({ timestamp: '1999-05-01T00:00:00.000Z' }));
    expect(res.status).toBe(400);
  });

  it('la vista previa avisa de lo que el guardado rechaza', async () => {
    lookup.mockClear();
    const res = await request(app).post('/api/transactions/manual/preview').send(compra({ timestamp: '1999-05-01T00:00:00.000Z' }));
    expect(res.status).toBe(200);
    expect(res.body.warnings.join(' ')).toMatch(/anterior al 1 de enero de 2009/);
    const desconocido = await request(app).post('/api/transactions/manual/preview').send(compra({ asset: 'INVENTADO' }));
    expect(desconocido.body.warnings.join(' ')).toMatch(/no está en el catálogo/);
    // Con la operación inválida no se consulta el precio externo.
    expect(desconocido.body.priceEur).toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });
});
