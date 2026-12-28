import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Una retirada manual sin wallet de destino queda pendiente de destino y sale en
// el aviso como las importadas; asignar el destino después quita el aviso (#680).
// El alta nueva exige destino (#676): el caso sin destino llega por la edición.

vi.mock('../../modules/prices/binance', async (original) => ({
  ...(await original<typeof import('../../modules/prices/binance')>()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
  lookupHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));
vi.mock('../../modules/prices/momento', () => ({ getPrecioMomentoEur: vi.fn(() => Promise.resolve({ precio: 12000, fuente: '1m' })) }));

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
let origen: string;
let destino: string;
let id: string;

const retirada = (extra: Record<string, unknown> = {}) => ({
  operationType: 'WITHDRAW', asset: 'BTC', amount: 0.4, amountNet: 0.4,
  wallet_id: origen, destinationWalletId: destino, timestamp: '2024-03-01T10:00:00.000Z', ...extra,
});

async function pendiente() {
  return (await pool.query('SELECT destination_pending AS p FROM transactions WHERE id = $1', [id])).rows[0].p as boolean;
}

async function avisoPendientes() {
  const { collectNotifications } = await import('../../modules/notifications/collect');
  return (await collectNotifications()).find(n => n.id === 'pending-withdrawals');
}

describe('Retirada manual sin destino (#680)', () => {
  beforeAll(async () => {
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    origen = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Origen pendiente', 'exchange') RETURNING id`)).rows[0].id;
    destino = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Destino pendiente', 'hardware') RETURNING id`)).rows[0].id;
    app = (await import('../../app')).default;
    const compra = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY_FIAT', asset: 'BTC', amount: 1, costAsset: 'EUR', costAmount: 10000,
      wallet_id: origen, timestamp: '2024-01-01T12:00:00.000Z',
    });
    expect(compra.status).toBe(200);
    const alta = await request(app).post('/api/transactions/manual').send(retirada());
    expect(alta.status).toBe(200);
    id = (await pool.query(`SELECT id FROM transactions WHERE operation_type = 'WITHDRAW'`)).rows[0].id;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    // El recálculo en segundo plano de las altas sigue usando la base: se espera antes de cerrarla.
    await (await import('../../modules/fifo/recalculo')).recalculosTerminados();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('con destino no está pendiente ni genera aviso', async () => {
    expect(await pendiente()).toBe(false);
    expect(await avisoPendientes()).toBeUndefined();
  });

  it('sin destino queda pendiente y aparece en el aviso', async () => {
    const put = await request(app).put(`/api/transactions/${id}`).send(retirada({ destinationWalletId: null }));
    expect(put.status).toBe(200);
    expect(await pendiente()).toBe(true);
    const aviso = await avisoPendientes();
    expect(aviso?.count).toBe(1);
    expect(aviso?.message).toContain('BTC');
  });

  it('asignar después el destino quita el aviso', async () => {
    const put = await request(app).put(`/api/transactions/${id}`).send(retirada());
    expect(put.status).toBe(200);
    expect(await pendiente()).toBe(false);
    expect(await avisoPendientes()).toBeUndefined();
  });

  it('una operación que no es retirada nunca queda pendiente', async () => {
    const put = await request(app).put(`/api/transactions/${id}`).send({
      operationType: 'BUY_FIAT', asset: 'BTC', amount: 0.1, costAsset: 'EUR', costAmount: 1000,
      wallet_id: origen, timestamp: '2024-03-01T10:00:00.000Z',
    });
    expect(put.status).toBe(200);
    expect(await pendiente()).toBe(false);
  });
});
