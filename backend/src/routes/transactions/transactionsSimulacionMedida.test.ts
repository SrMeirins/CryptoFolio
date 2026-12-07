import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Medida de la vista previa de «Nueva operación» (#551) con un historial grande
// sintético. Solo se ejecuta a mano: MEDIR_SIMULACION=<operaciones> npx vitest run <este fichero>.

vi.mock('../../modules/prices/binance', async (original) => ({
  ...(await original<typeof import('../../modules/prices/binance')>()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
  lookupHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));
vi.mock('../../modules/prices/momento', () => ({ getPrecioMomentoEur: vi.fn(() => Promise.resolve({ precio: 100, fuente: '1m' })) }));

const N = Number(process.env.MEDIR_SIMULACION) || 0;
let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
const wallets: string[] = [];

describe.skipIf(!N)(`vista previa con ${N} operaciones sintéticas (#551)`, () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    for (let w = 0; w < 4; w++) wallets.push((await pool.query(`INSERT INTO wallets (name, type) VALUES ($1, 'exchange') RETURNING id`, [`Medida ${w}`])).rows[0].id);
    // Compras y ventas alternas de 6 activos en 4 wallets, una por hora desde 2020.
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, price_per_unit, wallet_id)
       SELECT CASE WHEN i % 3 = 2 THEN 'SELL_FIAT' ELSE 'BUY_FIAT' END::operation_type,
              TIMESTAMPTZ '2020-01-01' + i * INTERVAL '1 hour',
              (ARRAY['BTC','ETH','SOL','ADA','XRP','DOT'])[1 + i % 6], 1, 1, 'EUR', 100, 100,
              ($1::uuid[])[1 + (i / 6) % 4]
       FROM generate_series(0, $2::int - 1) AS i`,
      [wallets, N]);
    app = (await import('../../app')).default;
    const { runFifoEngine } = await import('../../modules/fifo/engine');
    const t0 = Date.now();
    await runFifoEngine();
    console.log(`[MEDIDA] motor completo con ${N} operaciones: ${Date.now() - t0} ms`);
  }, 600_000);

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('mide la vista previa de una venta', async () => {
    const tiempos: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t0 = Date.now();
      const res = await request(app).post('/api/transactions/manual/preview').send({
        operationType: 'SELL_FIAT', asset: 'BTC', amount: 0.5, costAsset: 'EUR', costAmount: 60,
        wallet_id: wallets[0], timestamp: '2021-06-01T12:00:00.000Z',
      });
      tiempos.push(Date.now() - t0);
      expect(res.status).toBe(200);
      console.log(`[MEDIDA] vista previa ${i + 1}: ${tiempos[i]} ms, efecto ${res.body.efecto ? 'sí' : `no (${res.body.motivoSinEfecto})`}`);
    }
  }, 600_000);
});
