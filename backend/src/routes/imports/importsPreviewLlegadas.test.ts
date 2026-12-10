import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

vi.mock('../../modules/prices/binance', () => ({
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

// Vista previa con depósitos que son la llegada de un traspaso ya registrado (#693).
// Fichero propio: db/client se carga una vez por fichero de test. Datos sintéticos.
const HEADER = 'User ID,Time,Account,Operation,Coin,Change,Remark';
const csv = (rows: string[]) => Buffer.from([HEADER, ...rows].join('\n'), 'utf-8');

describe('POST /api/imports/preview: depósitos emparejados con su salida (#693)', () => {
  let testDb: TestDatabase;
  let app: express.Express;
  let pool: typeof import('../../db/client')['pool'];

  async function retirada(ts: string, asset: string, amount: number, destino: string) {
    const bitvavo = (await pool.query(`SELECT id FROM wallets WHERE name = 'Bitvavo'`)).rows[0].id;
    await pool.query(
      `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, wallet_id, destination_wallet_id, destination_pending, account)
       VALUES ($1, 'WITHDRAW', $2, $3, $4, $4, $5, $6, FALSE, 'Bitvavo')`,
      [randomUUID(), ts, asset, amount, bitvavo, destino],
    );
  }

  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = (await import('../../db/client')).pool;
    const spot = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
    await retirada('2024-06-01T10:00:00Z', 'XRP', 10, spot);
    const { default: preview } = await import('./importsPreview');
    app = express();
    app.use('/api/imports', preview);
  });
  afterAll(async () => { await pool.end(); await testDb.teardown(); });

  const DEPOSITOS = ['1,2024-06-01 10:20:00,Spot,Deposit,XRP,10,', '1,2024-06-01 12:00:00,Spot,Deposit,SOL,2,'];

  it('no pide coste al depósito que es la llegada de una salida guardada, y sí al resto', async () => {
    const r = await request(app).post('/api/imports/preview').attach('file', csv(DEPOSITOS), 'a.csv');
    expect(r.status).toBe(200);
    expect(r.body.depositReviews.map((d: { asset: string }) => d.asset)).toEqual(['SOL']);
    expect(r.body.llegadasTraspaso).toEqual([expect.objectContaining({ asset: 'XRP', amount: 10, origen: 'Bitvavo' })]);
  });

  it('sin salida guardada, ambos depósitos piden coste', async () => {
    const r = await request(app).post('/api/imports/preview')
      .attach('file', csv(['1,2024-06-01 10:20:00,Spot,Deposit,XRP,7,', DEPOSITOS[1]]), 'a.csv');
    expect(r.body.depositReviews.map((d: { asset: string }) => d.asset).sort()).toEqual(['SOL', 'XRP']);
    expect(r.body.llegadasTraspaso).toEqual([]);
  });
});
