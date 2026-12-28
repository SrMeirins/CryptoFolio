import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Filtro «destino pendiente» del Historial y asignación del destino desde su panel (#724).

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

const retirada = (extra: Record<string, unknown> = {}) => ({
  operationType: 'WITHDRAW', asset: 'BTC', amount: 0.4, amountNet: 0.4,
  wallet_id: origen, destinationWalletId: destino, timestamp: '2024-03-01T10:00:00.000Z', ...extra,
});

async function avisoPendientes() {
  const { collectNotifications } = await import('../../modules/notifications/collect');
  return (await collectNotifications()).find(n => n.id === 'pending-withdrawals');
}

describe('Retiros pendientes de destino en el Historial (#724)', () => {
  let otro: string;
  let pendienteId: string;
  const SIN_ID = '00000000-0000-4000-8000-000000000000';

  beforeAll(async () => {
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    origen = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Origen 724', 'exchange') RETURNING id`)).rows[0].id;
    destino = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Destino 724', 'hardware') RETURNING id`)).rows[0].id;
    otro = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Otro exchange 724', 'exchange') RETURNING id`)).rows[0].id;
    app = (await import('../../app')).default;
    await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY_FIAT', asset: 'BTC', amount: 2, costAsset: 'EUR', costAmount: 20000,
      wallet_id: origen, timestamp: '2024-01-01T12:00:00.000Z',
    });
    const conDestino = await request(app).post('/api/transactions/manual').send(retirada({ amount: 0.1, amountNet: 0.1 }));
    expect(conDestino.status).toBe(200);
    const sin = await request(app).post('/api/transactions/manual').send(retirada());
    pendienteId = sin.body.id;
    const put = await request(app).put(`/api/transactions/${pendienteId}`).send(retirada({ destinationWalletId: null }));
    expect(put.status).toBe(200);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    // El recálculo en segundo plano de las altas sigue usando la base: se espera antes de cerrarla.
    await (await import('../../modules/fifo/recalculo')).recalculosTerminados();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('el filtro devuelve solo los retiros sin destino', async () => {
    const todos = await request(app).get('/api/transactions');
    expect(todos.body.transactions.length).toBeGreaterThan(1);
    const r = await request(app).get('/api/transactions?destination_pending=true');
    expect(r.status).toBe(200);
    expect(r.body.transactions.map((t: { id: string }) => t.id)).toEqual([pendienteId]);
    expect(r.body.transactions[0].destination_pending).toBe(true);
  });

  it('rechaza un destino que no es una wallet propia y no toca nada', async () => {
    const r = await request(app).patch(`/api/transactions/${pendienteId}/destino`).send({ destino: otro });
    expect(r.status).toBe(400);
    expect(await pool.query('SELECT 1 FROM transactions WHERE id = $1 AND destination_pending', [pendienteId]).then(x => x.rowCount)).toBe(1);
  });

  it('rechaza un cuerpo inválido y una operación inexistente', async () => {
    expect((await request(app).patch(`/api/transactions/${pendienteId}/destino`).send({ destino: 'x' })).status).toBe(400);
    expect((await request(app).patch(`/api/transactions/${pendienteId}/destino`).send({ destino, extra: 1 })).status).toBe(400);
    expect((await request(app).patch(`/api/transactions/${SIN_ID}/destino`).send({ destino })).status).toBe(404);
  });

  it('rechaza la propia wallet de origen como destino', async () => {
    const r = await request(app).patch(`/api/transactions/${pendienteId}/destino`).send({ destino: origen });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/origen/);
  });

  it('«mi wallet no registrada» sin la wallet «Wallets externas» responde 409 y deja el retiro pendiente', async () => {
    const guardada = (await pool.query(`SELECT * FROM wallets WHERE name = 'Wallets externas'`)).rows[0];
    if (guardada) await pool.query(`UPDATE wallets SET name = 'Wallets externas (renombrada)' WHERE id = $1`, [guardada.id]);
    try {
      const r = await request(app).patch(`/api/transactions/${pendienteId}/destino`).send({ destino: '__external__' });
      expect(r.status).toBe(409);
      expect(r.body.error).toMatch(/Wallets externas/);
      expect((await pool.query('SELECT destination_pending AS p FROM transactions WHERE id = $1', [pendienteId])).rows[0].p).toBe(true);
    } finally {
      if (guardada) await pool.query(`UPDATE wallets SET name = 'Wallets externas' WHERE id = $1`, [guardada.id]);
    }
  });

  it('asigna la wallet, quita el aviso y el filtro deja de devolverlo', async () => {
    const r = await request(app).patch(`/api/transactions/${pendienteId}/destino`).send({ destino });
    expect(r.status).toBe(200);
    expect(r.body.success).toBe(true);
    const fila = (await pool.query('SELECT destination_wallet_id AS d, destination_pending AS p FROM transactions WHERE id = $1', [pendienteId])).rows[0];
    expect(fila).toEqual({ d: destino, p: false });
    expect((await request(app).get('/api/transactions?destination_pending=true')).body.transactions).toHaveLength(0);
    expect(await avisoPendientes()).toBeUndefined();
  });

  it('no se puede reasignar un retiro que ya no está pendiente', async () => {
    const r = await request(app).patch(`/api/transactions/${pendienteId}/destino`).send({ destino });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/no está pendiente/);
  });

  it('«perdido» convierte el retiro pendiente en una pérdida', async () => {
    const put = await request(app).put(`/api/transactions/${pendienteId}`).send(retirada({ destinationWalletId: null }));
    expect(put.status).toBe(200);
    const r = await request(app).patch(`/api/transactions/${pendienteId}/destino`).send({ destino: '__lost__' });
    expect(r.status).toBe(200);
    const fila = (await pool.query('SELECT operation_type AS t, destination_pending AS p FROM transactions WHERE id = $1', [pendienteId])).rows[0];
    expect(fila).toEqual({ t: 'LOST', p: false });
  });
});

