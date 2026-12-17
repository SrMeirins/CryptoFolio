import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Quinta ronda de «Nueva operación» (#551): POST, PUT y la vista previa escriben
// la misma fila; compra o venta con EUR sin importe se rechaza; la compra con
// cripto exige que exista lo entregado; el activo del catálogo completa un
// símbolo sin id y va en la misma transacción que la operación. Datos sintéticos.

const { precio, porSimbolo } = vi.hoisted(() => ({ precio: { valor: 100 }, porSimbolo: [] as string[] }));
vi.mock('../../modules/prices/binance', async (original) => ({
  ...(await original<typeof import('../../modules/prices/binance')>()),
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: vi.fn((asset: string) => { porSimbolo.push(asset); return Promise.resolve(precio.valor); }),
  lookupHistoricalPriceEur: vi.fn(() => Promise.resolve(precio.valor)),
}));
// Precio de mercado de la comisión: 12.000 EUR por BTC.
vi.mock('../../modules/prices/momento', () => ({ getPrecioMomentoEur: vi.fn(() => Promise.resolve({ precio: 12000, fuente: '1m' })) }));

let testDb: TestDatabase;
let pool: Pool;
// El recálculo va en segundo plano (#713): se espera antes de mirar los lotes.
const alDia = async () => (await import('../../modules/fifo/recalculo')).recalculosTerminados();
let app: import('express').Express;
let origen: string;
let destino: string;

async function motor() {
  const { runFifoEngine } = await import('../../modules/fifo/engine');
  await runFifoEngine();
}

describe('Nueva operación: quinta ronda (#551)', () => {
  beforeAll(async () => {
    // El precio de un activo del catálogo se pide a CoinGecko: sin red en los tests.
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    origen = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Origen quinta', 'exchange') RETURNING id`)).rows[0].id;
    destino = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Destino quinta', 'hardware') RETURNING id`)).rows[0].id;
    app = (await import('../../app')).default;
    const compra = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY_FIAT', asset: 'BTC', amount: 1, costAsset: 'EUR', costAmount: 10000,
      wallet_id: origen, timestamp: '2024-01-01T12:00:00.000Z',
    });
    expect(compra.status).toBe(200);
    await alDia();
  });

  afterAll(async () => {
    await alDia();
    vi.unstubAllEnvs();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('la vista previa de asignar destino a una retirada importada pendiente es igual a lo que se guarda', async () => {
    const imp = (await pool.query(`INSERT INTO csv_imports (filename, file_hash) VALUES ('pendiente.csv', 'hash-pendiente') RETURNING id`)).rows[0].id;
    const id = (await pool.query(
      `INSERT INTO transactions (import_id, operation_type, timestamp, asset, amount, amount_net, fee_asset, fee_amount,
         wallet_id, account, manually_added, destination_pending)
       VALUES ($1, 'WITHDRAW', '2024-03-01T10:00:00.000Z', 'BTC', 0.4, 0.4, 'BTC', 0.001, $2, 'Spot', false, true) RETURNING id`,
      [imp, origen])).rows[0].id as string;
    await motor();
    const edicion = {
      operationType: 'WITHDRAW', asset: 'BTC', amount: 0.4, amountNet: 0.4, feeAsset: 'BTC', feeAmount: 0.001,
      wallet_id: origen, destinationWalletId: destino, timestamp: '2024-03-01T10:00:00.000Z',
    };
    const prev = await request(app).post('/api/transactions/manual/preview').send({ ...edicion, editId: id });
    expect(prev.status).toBe(200);
    // Con destino deja de estar pendiente: la comisión es una transmisión (0,001 BTC a 12.000 EUR frente a 10 EUR de coste).
    expect(prev.body.efecto.gananciaPerdidaEur).toBeCloseTo(2, 6);

    const put = await request(app).put(`/api/transactions/${id}`).send(edicion);
    expect(put.status).toBe(200);
    await alDia();
    const real = await pool.query(
      `SELECT SUM(gain_loss_eur)::float8 AS g, COUNT(*)::int AS n FROM fifo_lot_consumptions WHERE consuming_transaction_id = $1`, [id]);
    expect(real.rows[0].g).toBeCloseTo(prev.body.efecto.gananciaPerdidaEur, 6);
    expect(real.rows[0].n).toBe(prev.body.efecto.consumos.length);
    const fila = await pool.query('SELECT destination_pending, destination_wallet_id FROM transactions WHERE id = $1', [id]);
    expect(fila.rows[0]).toEqual({ destination_pending: false, destination_wallet_id: destino });
    const enDestino = await pool.query(`SELECT SUM(quantity_remaining)::float8 AS q FROM fifo_lots WHERE wallet_id = $1 AND asset = 'BTC'`, [destino]);
    expect(enDestino.rows[0].q).toBeCloseTo(0.4, 9);
  });

  it('al editar sin precio de mercado, el PUT deduce el precio del importe como el POST', async () => {
    precio.valor = 0;
    try {
      const alta = await request(app).post('/api/transactions/manual').send({
        operationType: 'BUY_FIAT', asset: 'BTC', amount: 2, costAsset: 'EUR', costAmount: 300,
        wallet_id: origen, timestamp: '2024-04-01T12:00:00.000Z', notes: 'precio deducido',
      });
      expect(alta.status).toBe(200);
      await alDia();
      const { id } = (await pool.query(`SELECT id FROM transactions WHERE notes = 'precio deducido'`)).rows[0];
      expect((await pool.query('SELECT price_per_unit::float8 AS p FROM transactions WHERE id = $1', [id])).rows[0].p).toBeCloseTo(150, 9);
      const put = await request(app).put(`/api/transactions/${id}`).send({
        operationType: 'BUY_FIAT', asset: 'BTC', amount: 3, costAsset: 'EUR', costAmount: 300,
        wallet_id: origen, timestamp: '2024-04-01T12:00:00.000Z', notes: 'precio deducido',
      });
      expect(put.status).toBe(200);
      await alDia();
      expect((await pool.query('SELECT price_per_unit::float8 AS p FROM transactions WHERE id = $1', [id])).rows[0].p).toBeCloseTo(100, 9);
    } finally {
      precio.valor = 100;
    }
  });

  it('compra o venta con EUR sin precio y sin importe: 400 al crear, al editar y motivo en la vista previa', async () => {
    precio.valor = 0;
    try {
      const sinImporte = { operationType: 'SELL_FIAT', asset: 'BTC', amount: 0.1, wallet_id: origen, timestamp: '2024-05-01T12:00:00.000Z' };
      const antes = (await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n;
      const post = await request(app).post('/api/transactions/manual').send(sinImporte);
      expect(post.status).toBe(400);
      expect(post.body.error).toMatch(/importe en euros/);
      const compra = await request(app).post('/api/transactions/manual').send({ ...sinImporte, operationType: 'BUY_FIAT' });
      expect(compra.status).toBe(400);
      expect((await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n).toBe(antes);

      const { id } = (await pool.query(`SELECT id FROM transactions WHERE notes = 'precio deducido'`)).rows[0];
      const put = await request(app).put(`/api/transactions/${id}`).send({ ...sinImporte, operationType: 'BUY_FIAT' });
      expect(put.status).toBe(400);

      const prev = await request(app).post('/api/transactions/manual/preview').send(sinImporte);
      expect(prev.body.efecto).toBeNull();
      expect(prev.body.motivoSinEfecto).toMatch(/importe en euros/);
    } finally {
      precio.valor = 100;
    }
  });

  it('una compra con cripto exige que exista el activo entregado', async () => {
    const res = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY_CRYPTO', asset: 'BTC', amount: 0.01, costAsset: 'ZZNOEXISTE', costAmount: 5,
      wallet_id: origen, timestamp: '2024-05-01T12:00:00.000Z',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('ZZNOEXISTE');
  });

  it('un símbolo ya conocido sin id de CoinGecko se completa con el elegido en el catálogo', async () => {
    await pool.query(`INSERT INTO asset_metadata (symbol, name, coingecko_id) VALUES ('SINID', 'Sin id', NULL)`);
    const res = await request(app).post('/api/transactions/manual').send({
      operationType: 'DEPOSIT_CRYPTO', asset: 'SINID', amount: 5, wallet_id: origen,
      timestamp: '2024-05-01T12:00:00.000Z', activoCatalogo: { id: 'sin-id-real', name: 'Sin Id Real' },
    });
    expect(res.status).toBe(200);
    await alDia();
    const m = await pool.query(`SELECT coingecko_id, name FROM asset_metadata WHERE symbol = 'SINID'`);
    expect(m.rows[0]).toEqual({ coingecko_id: 'sin-id-real', name: 'Sin id' });
  });

  it('un activo nuevo del catálogo no busca su precio por símbolo (daría de alta otra moneda) y se registra con el id elegido', async () => {
    porSimbolo.length = 0;
    const res = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY_FIAT', asset: 'CATNUEVO', amount: 4, costAsset: 'EUR', costAmount: 20, wallet_id: origen,
      timestamp: '2024-05-01T12:00:00.000Z', activoCatalogo: { id: 'cat-nuevo-bueno', name: 'Cat Nuevo' },
    });
    expect(res.status).toBe(200);
    await alDia();
    expect(porSimbolo).not.toContain('CATNUEVO');
    expect((await pool.query(`SELECT coingecko_id FROM asset_metadata WHERE symbol = 'CATNUEVO'`)).rows[0].coingecko_id).toBe('cat-nuevo-bueno');
    // Sin precio del catálogo (proveedor fuera de los tests), el precio sale del importe.
    expect((await pool.query(`SELECT price_per_unit::float8 AS p FROM transactions WHERE asset = 'CATNUEVO'`)).rows[0].p).toBeCloseTo(5, 9);
  });

  it('un símbolo con otro id: 409 sin guardar la operación ni tocar el activo', async () => {
    await pool.query(`INSERT INTO asset_metadata (symbol, name, coingecko_id) VALUES ('OTROID', 'Otro', 'otro-id')`);
    const antes = (await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n;
    const res = await request(app).post('/api/transactions/manual').send({
      operationType: 'DEPOSIT_CRYPTO', asset: 'OTROID', amount: 5, wallet_id: origen,
      timestamp: '2024-05-01T12:00:00.000Z', activoCatalogo: { id: 'distinto-id', name: 'Distinto' },
    });
    expect(res.status).toBe(409);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n).toBe(antes);
    expect((await pool.query(`SELECT coingecko_id FROM asset_metadata WHERE symbol = 'OTROID'`)).rows[0].coingecko_id).toBe('otro-id');
  });

  it('si la operación no se puede insertar, el activo del catálogo tampoco queda registrado (misma transacción)', async () => {
    const { escribirOperacion } = await import('./transactionsInsert');
    const { db } = await import('../../db/client');
    const op = {
      fila: {
        operationType: 'DEPOSIT_CRYPTO', timestamp: new Date('2024-05-01T12:00:00Z'), asset: 'NUEVOTX', amount: 1, amountNet: 1,
        costAsset: null, costAmount: null, pricePerUnit: null, feeAsset: null, feeAmount: null,
        // Wallet inexistente: el INSERT falla por la clave foránea.
        walletId: '00000000-0000-4000-8000-000000000000', destinationWalletId: null, notes: null,
      },
      activoCatalogo: { id: 'nuevo-tx', name: 'Nuevo' },
    };
    await expect(db.transaction(client => escribirOperacion(client, op, null))).rejects.toThrow();
    // registrarActivoDelCatalogo dice si el id quedó escrito: solo entonces se recuerda en memoria.
    const { registrarActivoDelCatalogo } = await import('../../modules/prices/catalogoCoinGecko');
    expect(await db.transaction(client => registrarActivoDelCatalogo(client, 'SINID', { id: 'sin-id-real', name: 'x' }))).toBe(true);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM asset_metadata WHERE symbol = 'NUEVOTX'`)).rows[0].n).toBe(0);
  });
});
