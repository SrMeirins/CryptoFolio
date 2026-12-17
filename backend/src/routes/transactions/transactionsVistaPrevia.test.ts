import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// «Nueva operación» (#551): la vista previa no escribe nada en la base de datos
// (ni símbolos desconocidos en asset_metadata ni centinelas en price_cache), el
// hash de la transacción se guarda y se valida, y los saldos por wallet salen
// de los lotes. Sin red: los precios no llegan de ninguna fuente.

let testDb: TestDatabase;
let pool: Pool;
// El recálculo va en segundo plano (#713): se espera antes de mirar los lotes.
const alDia = async () => (await import('../../modules/fifo/recalculo')).recalculosTerminados();
let app: import('express').Express;
let walletId: string;

const huella = async () => {
  const r = await pool.query(`SELECT
    (SELECT COUNT(*) FROM asset_metadata)::int AS activos,
    (SELECT COUNT(*) FROM price_cache)::int AS precios,
    (SELECT COUNT(*) FROM transactions)::int AS operaciones,
    (SELECT COUNT(*) FROM fifo_lots)::int AS lotes`);
  return r.rows[0];
};

describe('vista previa sin efectos y hash de la operación (#551)', () => {
  beforeAll(async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('sin red en los tests'))));
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet vista previa', 'hardware') RETURNING id`)).rows[0].id;
    app = (await import('../../app')).default;
    const compra = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY_FIAT', asset: 'BTC', amount: 2, costAsset: 'EUR', costAmount: 200, pricePerUnit: 100,
      wallet_id: walletId, timestamp: '2024-01-10T12:00:00.000Z',
    });
    expect(compra.status).toBe(200);
    await alDia();
  });

  afterAll(async () => {
    await alDia();
    vi.unstubAllGlobals();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('con un símbolo desconocido no cambia asset_metadata ni price_cache', async () => {
    const antes = await huella();
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'BUY_FIAT', asset: 'ZZDESCONOCIDO', amount: 1, wallet_id: walletId, timestamp: '2024-02-01T12:00:00.000Z',
    });
    expect(res.status).toBe(200);
    await alDia();
    expect(res.body.priceEur).toBeNull();
    expect(await huella()).toEqual(antes);
  });

  it('con un activo conocido y sin precio disponible tampoco guarda el centinela', async () => {
    const antes = await huella();
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'SELL_FIAT', asset: 'BTC', amount: 1, wallet_id: walletId, timestamp: '2024-03-01T12:00:00.000Z',
    });
    expect(res.status).toBe(200);
    await alDia();
    expect(await huella()).toEqual(antes);
  });

  it('una comisión sin activo no se simula: el motivo dice qué hacer (#679)', async () => {
    const destino = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Destino vista previa', 'exchange') RETURNING id`)).rows[0].id;
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'TRANSFER_INTERNAL', asset: 'BTC', amount: 0.1, feeAmount: 0.001,
      wallet_id: walletId, destinationWalletId: destino, timestamp: '2024-03-01T12:00:00.000Z',
    });
    expect(res.status).toBe(200);
    await alDia();
    expect(res.body.efecto).toBeFalsy();
    expect(res.body.motivoSinEfecto).toBe('Falta el activo de la comisión de red: elígelo o deja la comisión a cero');
  });

  it('el hash se guarda al crear, se conserva al editar sin enviarlo y se cambia al enviarlo', async () => {
    const hash = 'A'.repeat(64);
    const crea = await request(app).post('/api/transactions/manual').send({
      operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 0.5, pricePerUnit: 100, txHash: hash,
      wallet_id: walletId, timestamp: '2024-04-01T12:00:00.000Z',
    });
    expect(crea.status).toBe(200);
    await alDia();
    const fila = (await pool.query(`SELECT id, tx_hash FROM transactions WHERE operation_type = 'DEPOSIT_CRYPTO'`)).rows[0];
    expect(fila.tx_hash).toBe(hash);

    const base = { operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 0.5, pricePerUnit: 100, wallet_id: walletId, timestamp: '2024-04-01T12:00:00.000Z' };
    expect((await request(app).put(`/api/transactions/${fila.id}`).send(base)).status).toBe(200);
    expect((await pool.query('SELECT tx_hash FROM transactions WHERE id = $1', [fila.id])).rows[0].tx_hash).toBe(hash);

    expect((await request(app).put(`/api/transactions/${fila.id}`).send({ ...base, txHash: 'nuevo-hash_1' })).status).toBe(200);
    expect((await pool.query('SELECT tx_hash FROM transactions WHERE id = $1', [fila.id])).rows[0].tx_hash).toBe('nuevo-hash_1');

    expect((await request(app).put(`/api/transactions/${fila.id}`).send({ ...base, txHash: '' })).status).toBe(200);
    expect((await pool.query('SELECT tx_hash FROM transactions WHERE id = $1', [fila.id])).rows[0].tx_hash).toBeNull();
  });

  it.each([
    ['con HTML', '<script>alert(1)</script>'],
    ['con espacios', 'hash con espacios'],
    ['demasiado largo', 'a'.repeat(129)],
  ])('rechaza con 400 un hash %s', async (_n, txHash) => {
    const res = await request(app).post('/api/transactions/manual').send({
      operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 1, txHash, wallet_id: walletId, timestamp: '2024-05-01T12:00:00.000Z',
    });
    expect(res.status).toBe(400);
  });

  it('GET /api/v1/saldos-wallet devuelve el saldo por activo y wallet', async () => {
    const res = await request(app).get('/api/v1/saldos-wallet');
    expect(res.status).toBe(200);
    await alDia();
    const btc = (res.body as { asset: string; wallet_id: string; saldo: number }[]).find(s => s.asset === 'BTC' && s.wallet_id === walletId);
    // 2 de la compra más 0,5 del depósito de la prueba anterior.
    expect(btc?.saldo).toBeCloseTo(2.5, 6);
  });
});
