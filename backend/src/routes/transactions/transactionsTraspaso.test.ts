import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Traspaso entre wallets propias desde «Nueva operación» (#676): se guarda como
// WITHDRAW con destino, igual que los importadores, y el FIFO da los mismos
// lotes. La comisión de red en el mismo activo es una transmisión y el efecto
// estimado coincide con el del motor. Datos sintéticos.

vi.mock('../../modules/prices/binance', async (original) => ({
  ...(await original<typeof import('../../modules/prices/binance')>()),
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
  lookupHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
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

const traspaso = (extra: Record<string, unknown> = {}) => ({
  operationType: 'WITHDRAW', asset: 'BTC', amount: 0.4, amountNet: 0.4, feeAsset: 'BTC', feeAmount: 0.001,
  wallet_id: origen, destinationWalletId: destino, timestamp: '2024-03-01T10:00:00.000Z', ...extra,
});

/** Columnas que definen el traspaso y lotes y consumos que deja el motor. */
async function foto() {
  const tx = await pool.query(
    `SELECT operation_type, asset, amount::float8, amount_net::float8, fee_asset, fee_amount::float8,
            wallet_id, destination_wallet_id, destination_pending
     FROM transactions WHERE operation_type = 'WITHDRAW'`);
  const lotes = await pool.query(
    `SELECT wallet_id, asset, quantity_original::float8, quantity_remaining::float8, cost_basis_eur::float8, opened_at, is_closed
     FROM fifo_lots ORDER BY wallet_id, opened_at, quantity_original`);
  const consumos = await pool.query(
    `SELECT c.quantity_consumed::float8, c.cost_basis_consumed_eur::float8, c.proceeds_eur::float8,
            c.gain_loss_eur::float8, c.fiscal_event_type
     FROM fifo_lot_consumptions c JOIN transactions t ON t.id = c.consuming_transaction_id
     WHERE t.operation_type = 'WITHDRAW' ORDER BY c.quantity_consumed`);
  return { tx: tx.rows, lotes: lotes.rows, consumos: consumos.rows };
}

/** Quita los retiros (el motor rehace los lotes después). */
async function borrarRetiradas() {
  await pool.query('DELETE FROM fifo_lot_consumptions');
  await pool.query('DELETE FROM fifo_lots');
  await pool.query(`DELETE FROM transactions WHERE operation_type = 'WITHDRAW'`);
}

async function motor() {
  const { runFifoEngine } = await import('../../modules/fifo/engine');
  await runFifoEngine();
}

describe('Traspaso entre wallets propias (#676)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    origen = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Origen traspaso', 'exchange') RETURNING id`)).rows[0].id;
    destino = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Destino traspaso', 'hardware') RETURNING id`)).rows[0].id;
    app = (await import('../../app')).default;
    // 1 BTC comprado por 10.000 EUR en la wallet de origen.
    const compra = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY_FIAT', asset: 'BTC', amount: 1, costAsset: 'EUR', costAmount: 10000,
      wallet_id: origen, timestamp: '2024-01-01T12:00:00.000Z',
    });
    expect(compra.status).toBe(200);
    await alDia();
  });

  afterAll(async () => {
    await alDia();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('un traspaso manual queda igual en la base de datos y en el FIFO que el mismo traspaso importado', async () => {
    const manual = await request(app).post('/api/transactions/manual').send(traspaso());
    expect(manual.status).toBe(200);
    await alDia();
    const deManual = await foto();
    expect(deManual.tx).toHaveLength(1);

    // El mismo traspaso, como lo inserta el importador: cantidad neta, comisión en el mismo activo y destino.
    await borrarRetiradas();
    const imp = (await pool.query(`INSERT INTO csv_imports (filename, file_hash) VALUES ('sintetico.csv', 'hash-traspaso') RETURNING id`)).rows[0].id;
    await pool.query(
      `INSERT INTO transactions (import_id, operation_type, timestamp, asset, amount, amount_net, fee_asset, fee_amount,
         wallet_id, account, manually_added, destination_wallet_id, destination_pending)
       VALUES ($1, 'WITHDRAW', '2024-03-01T10:00:00.000Z', 'BTC', 0.4, 0.4, 'BTC', 0.001, $2, 'Spot', false, $3, false)`,
      [imp, origen, destino]);
    await motor();
    const deImportado = await foto();

    expect(deManual).toEqual(deImportado);
    // Llegan 0,4 BTC a la de destino con su coste (4.000 EUR) y su fecha de compra; la comisión sale del origen.
    const enDestino = deImportado.lotes.filter(l => l.wallet_id === destino);
    expect(enDestino).toHaveLength(1);
    expect(enDestino[0].quantity_remaining).toBeCloseTo(0.4, 9);
    expect(enDestino[0].cost_basis_eur).toBeCloseTo(4000, 6);
    expect(new Date(enDestino[0].opened_at).toISOString()).toBe('2024-01-01T12:00:00.000Z');
    const enOrigen = deImportado.lotes.filter(l => l.wallet_id === origen);
    expect(enOrigen.reduce((s, l) => s + l.quantity_remaining, 0)).toBeCloseTo(0.599, 9);
  });

  it('el efecto fiscal estimado de la comisión coincide con el del motor tras guardar', async () => {
    await borrarRetiradas();
    await motor();
    const preview = await request(app).post('/api/transactions/manual/preview').send(traspaso());
    expect(preview.status).toBe(200);
    // 0,001 BTC a 12.000 EUR = 12 EUR obtenidos; coste FIFO 10 EUR: +2 EUR.
    expect(preview.body.efecto.gananciaPerdidaEur).toBeCloseTo(2, 6);

    const guardado = await request(app).post('/api/transactions/manual').send(traspaso());
    expect(guardado.status).toBe(200);
    await alDia();
    const real = await pool.query(
      `SELECT SUM(c.gain_loss_eur)::float8 AS g FROM fifo_lot_consumptions c
       JOIN transactions t ON t.id = c.consuming_transaction_id WHERE t.operation_type = 'WITHDRAW'`);
    expect(real.rows[0].g).toBeCloseTo(preview.body.efecto.gananciaPerdidaEur, 6);
  });

  it('rechaza la misma wallet como origen y destino, también en la vista previa', async () => {
    const res = await request(app).post('/api/transactions/manual').send(traspaso({ destinationWalletId: origen }));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/misma/);
    const prev = await request(app).post('/api/transactions/manual/preview').send(traspaso({ destinationWalletId: origen }));
    expect(prev.body.efecto).toBeNull();
  });

  it('una retirada nueva exige destino', async () => {
    const res = await request(app).post('/api/transactions/manual').send(traspaso({ destinationWalletId: null }));
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/destino/);
  });

  it('una retirada a una wallet externa se guarda con la wallet de sistema «Wallets externas»', async () => {
    const res = await request(app).post('/api/transactions/manual').send(traspaso({ destinationWalletId: null, destinoExterno: true, amount: 0.01, amountNet: 0.01, feeAmount: null, feeAsset: null }));
    expect(res.status).toBe(200);
    await alDia();
    const fila = await pool.query(
      `SELECT w.name, w.is_system FROM transactions t JOIN wallets w ON w.id = t.destination_wallet_id
       WHERE t.operation_type = 'WITHDRAW' AND t.amount = 0.01`);
    expect(fila.rows[0]).toEqual({ name: 'Wallets externas', is_system: true });
  });

  it('no deja retirar un activo que no está en la cartera', async () => {
    const res = await request(app).post('/api/transactions/manual').send(traspaso({ asset: 'ZZZ', feeAsset: 'ZZZ' }));
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('ZZZ');
  });
});
