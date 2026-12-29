import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import type { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// #738: la caché de emparejamientos del listado se invalida con las escrituras
// de la API (alta, edición y borrado de una operación), no solo con SQL directo.
// Datos sintéticos.
vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

let testDb: TestDatabase;
let pool: Pool;
let app: express.Express;
let origen = '';
let destino = '';
const alDia = async () => (await import('../../modules/fifo/recalculo')).recalculosTerminados();

type Fila = { id: string; traspaso_salida_id: string | null; traspaso_llegada_id: string | null };
const fila = async (id: string): Promise<Fila> => {
  const res = await request(app).get('/api/transactions?limit=200&group_fees=false');
  expect(res.status).toBe(200);
  return res.body.transactions.find((t: Fila) => t.id === id);
};
const retirada = (cantidad: number, hora: string) => ({
  wallet_id: origen, operationType: 'WITHDRAW', asset: 'SOL', amount: cantidad, amountNet: cantidad,
  destinationWalletId: destino, timestamp: `2025-05-01T${hora}:00.000Z`,
});

describe('caché de emparejamientos: invalidación por la API (#738)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = (await import('../../db/client')).pool;
    origen = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Origen 738', 'exchange') RETURNING id`)).rows[0].id;
    destino = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Destino 738', 'hardware') RETURNING id`)).rows[0].id;
    const { default: router } = await import('./index');
    app = express();
    app.use(express.json());
    app.use('/api/transactions', router);
  });
  afterAll(async () => { if (testDb) { await alDia(); await testDb.teardown(); } });

  it('POST, PUT y DELETE cambian el emparejamiento que muestra el listado', async () => {
    const deposito = await request(app).post('/api/transactions/manual').send({
      wallet_id: destino, operationType: 'DEPOSIT_CRYPTO', asset: 'SOL', amount: 2, amountNet: 2, timestamp: '2025-05-01T10:05:00.000Z',
    });
    expect(deposito.status).toBe(200);
    await alDia();
    expect((await fila(deposito.body.id)).traspaso_salida_id).toBeNull();

    // Alta: una salida de otra cantidad no encaja; sigue sin pareja.
    const salida = await request(app).post('/api/transactions/manual').send(retirada(3, '10:00'));
    expect(salida.status).toBe(200);
    await alDia();
    expect((await fila(deposito.body.id)).traspaso_salida_id).toBeNull();

    // Edición: la salida pasa a la misma cantidad y se empareja.
    const editada = await request(app).put(`/api/transactions/${salida.body.id}`).send(retirada(2, '10:00'));
    expect(editada.status).toBe(200);
    await alDia();
    expect((await fila(deposito.body.id)).traspaso_salida_id).toBe(salida.body.id);
    expect((await fila(salida.body.id)).traspaso_llegada_id).toBe(deposito.body.id);

    // Alta de una segunda salida más próxima: pasa a ser la pareja.
    const salida2 = await request(app).post('/api/transactions/manual').send(retirada(2, '10:04'));
    expect(salida2.status).toBe(200);
    await alDia();
    expect((await fila(deposito.body.id)).traspaso_salida_id).toBe(salida2.body.id);

    // Borrado: vuelve a la primera y, borrada esta, queda sin pareja.
    expect((await request(app).delete(`/api/transactions/${salida2.body.id}`)).status).toBe(200);
    await alDia();
    expect((await fila(deposito.body.id)).traspaso_salida_id).toBe(salida.body.id);
    expect((await request(app).delete(`/api/transactions/${salida.body.id}`)).status).toBe(200);
    await alDia();
    expect((await fila(deposito.body.id)).traspaso_salida_id).toBeNull();
  });
});
