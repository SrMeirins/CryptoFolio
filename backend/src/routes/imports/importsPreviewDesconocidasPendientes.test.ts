import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Reimportar un archivo con todas las filas conocidas ya importadas sigue ofreciendo catalogar
// los tipos desconocidos que quedan sin importar, y deja de ofrecer los que ya se importaron (#837).
// Datos sintéticos; fichero propio porque db/client se carga una vez por fichero.
vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
  refreshLivePrices: vi.fn(() => Promise.resolve()),
}));
vi.mock('../../modules/prices/coingecko', () => ({
  setCoinGeckoStatusCallback: vi.fn(),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
}));

const HEADER_BN = 'User ID,Time,Account,Operation,Coin,Change,Remark';
const binance = (rows: string[]) => Buffer.from([HEADER_BN, ...rows].join('\n'), 'utf-8');
const DEPOSITO = '1,2024-03-01 09:00:00,Spot,Deposit,EUR,100,';
const RARA_1 = '1,2024-03-02 10:00:00,Spot,Mystery Bonus,ABC,5,';
const RARA_2 = '1,2024-03-03 10:00:00,Spot,Odd Reward,ABC,7,';

describe('vista previa con tipos desconocidos pendientes (#837)', () => {
  let testDb: TestDatabase;
  let pool: Pool;
  let app: express.Express;
  let walletId: string;

  beforeAll(async () => {
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
    const { default: preview } = await import('./importsPreview');
    const { default: confirm } = await import('./importsConfirm');
    app = express();
    app.use('/api/imports', preview);
    app.use('/api/imports', confirm);
  });
  afterAll(async () => { await pool.end(); await testDb.teardown(); });

  const previa = async (file: Buffer, nombre: string) =>
    (await request(app).post('/api/imports/preview').attach('files', file, nombre)).body;
  const datos = (asset = 'ABC', timestamp = '2024-03-02T10:00:00.000Z') => ({
    operationType: 'AIRDROP', asset, amount: 5, pricePerUnit: 2, wallet_id: walletId, timestamp,
  });

  it('con las conocidas ya importadas, las desconocidas sin importar siguen pendientes; las importadas dejan de estarlo', async () => {
    // Primera importación: solo lo conocido, y se cataloga una de las dos desconocidas.
    const archivo = binance([DEPOSITO, RARA_1, RARA_2]);
    await request(app).post('/api/imports/confirm').field('exchanges', JSON.stringify(['binance']))
      .field('resolvedOperations', JSON.stringify({ 'Mystery Bonus': { applyToAll: false, data: datos() } }))
      .attach('files', archivo, 'primera.csv');

    const p = await previa(archivo, 'segunda.csv');
    expect(p.newCount).toBe(0);
    expect(p.duplicateCount).toBeGreaterThan(0);
    expect(p.validation.unknownOperations).toEqual(['Odd Reward']);
    expect(Object.keys(p.unknownOperationSamples)).toEqual(['Odd Reward']);
    expect(p.validation.warnings.join(' ')).toContain('Odd Reward');
    expect(p.validation.warnings.join(' ')).not.toContain('Mystery Bonus');
  });

  it('sin filas pendientes no queda ningún tipo desconocido', async () => {
    const archivo = binance(['1,2024-04-01 09:00:00,Spot,Deposit,EUR,50,', '1,2024-04-02 10:00:00,Spot,Mystery Bonus,DEF,3,']);
    await request(app).post('/api/imports/confirm').field('exchanges', JSON.stringify(['binance']))
      .field('resolvedOperations', JSON.stringify({ 'Mystery Bonus': { applyToAll: false, data: datos('DEF', '2024-04-02T10:00:00.000Z') } }))
      .attach('files', archivo, 'todo.csv');
    const p = await previa(archivo, 'todo-otra-vez.csv');
    expect(p.newCount).toBe(0);
    expect(p.validation.unknownOperations).toEqual([]);
    expect(p.unknownOperationSamples).toEqual({});
    expect(p.validation.warnings.join(' ')).not.toContain('desconocidas');
  });
});
