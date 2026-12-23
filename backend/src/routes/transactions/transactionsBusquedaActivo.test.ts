import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Búsquedas por activo de Nueva operación (#684): reescritas con un EXISTS por
// columna para usar los índices sobre UPPER(); deben dar lo mismo que antes,
// sin distinguir mayúsculas. Datos sintéticos.

vi.mock('../../modules/prices/binance', () => ({
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
  lookupHistoricalPriceEur: vi.fn(() => Promise.resolve(null)),
}));

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
let walletId: string;
let assetExistsInPortfolio: typeof import('./transactionsShared').assetExistsInPortfolio;

const ACTIVO_NUEVO = 'Activo nuevo: el efecto se calcula al guardar';

const preview = (extra: Record<string, unknown>) => request(app).post('/api/transactions/manual/preview').send({
  operationType: 'BUY', amount: 1, costAmount: 10, wallet_id: walletId,
  timestamp: '2024-03-01T12:00:00.000Z', ...extra,
});

describe('Nueva operación: búsqueda de activos con índices (#684)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet 684', 'hardware') RETURNING id`)).rows[0].id;
    app = (await import('../../app')).default;
    ({ assetExistsInPortfolio } = await import('./transactionsShared'));
    // Símbolos guardados en minúsculas: las columnas no fuerzan mayúsculas.
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, fee_asset, fee_amount, wallet_id)
       VALUES ('BUY_CRYPTO', '2024-01-01T12:00:00Z', 'qqqa', 1, 1, 'qqqc', 10, 'qqqf', 0.1, $1)`,
      [walletId],
    );
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('assetExistsInPortfolio encuentra el activo y el de coste sin distinguir mayúsculas', async () => {
    expect(await assetExistsInPortfolio(pool, 'QQQA')).toBe(true);
    expect(await assetExistsInPortfolio(pool, 'qQqC')).toBe(true);
  });

  it('assetExistsInPortfolio no cuenta el activo de la comisión ni símbolos ausentes', async () => {
    expect(await assetExistsInPortfolio(pool, 'QQQF')).toBe(false);
    expect(await assetExistsInPortfolio(pool, 'ZZZ684')).toBe(false);
  });

  it.each([
    ['activo', { asset: 'QQQA', costAsset: 'EUR' }],
    ['activo de coste', { asset: 'BTC', costAsset: 'QQQC' }],
    ['activo de comisión', { asset: 'BTC', costAsset: 'EUR', feeAsset: 'QQQF', feeAmount: 0.1 }],
  ])('la vista previa reconoce un símbolo ya usado como %s', async (_nombre, campos) => {
    const res = await preview(campos);
    expect(res.status).toBe(200);
    expect(res.body.motivoSinEfecto).not.toBe(ACTIVO_NUEVO);
  });

  it('la vista previa marca como nuevo un símbolo que no aparece en ninguna parte', async () => {
    const res = await preview({ asset: 'ZZZ684', costAsset: 'EUR', activoCatalogo: { id: 'zzz-684', name: 'ZZZ 684' } });
    expect(res.status).toBe(200);
    expect(res.body.motivoSinEfecto).toBe(ACTIVO_NUEVO);
  });
});
