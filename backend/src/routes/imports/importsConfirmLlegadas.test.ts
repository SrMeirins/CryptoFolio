import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Vista previa y confirmación de un depósito que es la llegada de un traspaso (#693):
// la confirmación no lo exige con coste, igual que la vista previa no lo pide.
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

const HEADER = 'User ID,Time,Account,Operation,Coin,Change,Remark';
const csv = (rows: string[]) => Buffer.from([HEADER, ...rows].join('\n'), 'utf-8');
const eventos = (text: string): Array<{ phase: string; message: string }> =>
  text.split('\n\n').map(l => l.trim()).filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)));

describe('vista previa y confirmación con la llegada de un traspaso (#693)', () => {
  let testDb: TestDatabase;
  let pool: Pool;
  let app: express.Express;

  beforeAll(async () => {
    // Tras confirmar, la app lanza en segundo plano la descarga de cierres: sin red en el test.
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    const bitvavo = (await pool.query(`SELECT id FROM wallets WHERE name = 'Bitvavo'`)).rows[0].id;
    const spot = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
    await pool.query(
      `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, wallet_id, destination_wallet_id, destination_pending, account)
       VALUES ($1, 'BUY', '2024-05-01T00:00:00Z', 'XRP', 10, 10, $2, NULL, FALSE, 'Bitvavo'),
              ($3, 'WITHDRAW', '2024-06-01T10:00:00Z', 'XRP', 10, 10, $2, $4, FALSE, 'Bitvavo')`,
      [randomUUID(), bitvavo, randomUUID(), spot],
    );
    const { default: preview } = await import('./importsPreview');
    const { default: confirm } = await import('./importsConfirm');
    app = express();
    app.use('/api/imports', preview);
    app.use('/api/imports', confirm);
  });
  afterAll(async () => { await pool.end(); await testDb.teardown(); });

  const LLEGADA = '1,2024-06-01 10:20:00,Spot,Deposit,XRP,10,';
  const SUELTO = '1,2024-06-02 10:20:00,Spot,Deposit,SOL,2,';

  it('la vista previa no pide coste a la llegada y la confirmación sin depositCosts la importa', async () => {
    const vista = await request(app).post('/api/imports/preview').attach('file', csv([LLEGADA]), 'a.csv');
    expect(vista.body.depositReviews).toEqual([]);
    expect(vista.body.llegadasTraspaso).toHaveLength(1);

    const res = await request(app).post('/api/imports/confirm').attach('file', csv([LLEGADA]), 'a.csv');
    const ev = eventos(res.text);
    expect(ev.find(e => e.phase === 'error')).toBeUndefined();
    expect(ev.at(-1)?.phase).toBe('done');
  });

  it('un depósito sin salida que lo explique sigue bloqueando la confirmación', async () => {
    const res = await request(app).post('/api/imports/confirm').attach('file', csv([SUELTO]), 'b.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('error');
    expect(ev.at(-1)?.message).toMatch(/1 depósito externo sin coste/);
  });

  // Lote de dos archivos: el retiro de Binance (destino elegido en la revisión) y su depósito en Bitvavo.
  const BITVAVO_HEADER = 'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address';
  const bitvavo = (rows: string[]) => Buffer.from([BITVAVO_HEADER, ...rows].join('\n'), 'utf-8');
  const retiro = (a: string) => `1,2024-07-01 10:00:00,Spot,Withdraw,${a},-10,`;
  const llegadaBitvavo = (a: string) => `UTC,2024-07-01,10:20:00,deposit,${a},10,,,,,,,Completed,tx-${a},`;

  async function confirmarLote(asset: string, destinos: (hash: string, wallet: string) => Record<string, string>) {
    const wallet = (await pool.query(`SELECT id FROM wallets WHERE name = 'Bitvavo'`)).rows[0].id;
    const vista = await request(app).post('/api/imports/preview')
      .attach('files', csv([retiro(asset)]), 'binance.csv').attach('files', bitvavo([llegadaBitvavo(asset)]), 'bitvavo.csv');
    const hash = vista.body.transactions.find((t: { operationType: string }) => t.operationType === 'WITHDRAW').rawRowHashes[0];
    return eventos((await request(app).post('/api/imports/confirm')
      .attach('files', csv([retiro(asset)]), 'binance.csv').attach('files', bitvavo([llegadaBitvavo(asset)]), 'bitvavo.csv')
      .field('exchanges', JSON.stringify(['binance', 'bitvavo']))
      .field('withdrawalDestinations', JSON.stringify(destinos(hash, wallet)))).text);
  }

  it('un retiro nuevo con destino elegido en el mismo lote exime a su depósito, por hash o por activo', async () => {
    const porHash = await confirmarLote('ADA', (h, w) => ({ [h]: w }));
    expect(porHash.find(e => e.phase === 'error')).toBeUndefined();
    expect(porHash.at(-1)?.phase).toBe('done');
  });

  it('con el destino por activo (como lo acepta el importador) también', async () => {
    const porActivo = await confirmarLote('ATOM', (_h, w) => ({ ATOM: w }));
    expect(porActivo.find(e => e.phase === 'error')).toBeUndefined();
    expect(porActivo.at(-1)?.phase).toBe('done');
  });

  it('sin destino elegido, el depósito del lote sigue bloqueando', async () => {
    const sin = await confirmarLote('NEAR', () => ({}));
    expect(sin.at(-1)?.phase).toBe('error');
  });

  it('un depósito guardado sin coste se cuenta una sola vez aunque haya varios archivos', async () => {
    await pool.query(
      `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, wallet_id, destination_pending, account, notes, deposito_externo)
       VALUES ($1, 'DEPOSIT_CRYPTO', '2024-01-01T00:00:00Z', 'DOT', 5, 5, (SELECT id FROM wallets WHERE name = 'Bitvavo'), FALSE, 'Bitvavo', 'Depósito de cripto externo', TRUE)`,
      [randomUUID()],
    );
    const res = await request(app).post('/api/imports/confirm')
      .attach('files', csv(['1,2024-08-01 10:00:00,Spot,Withdraw,LINK,-1,']), 'a.csv')
      .attach('files', csv(['1,2024-08-02 10:00:00,Spot,Withdraw,LINK,-2,']), 'b.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('error');
    expect(ev.at(-1)?.message).toMatch(/hay 1 depósito externo/);
  });
});
