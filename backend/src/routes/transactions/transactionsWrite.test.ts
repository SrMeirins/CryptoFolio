import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Cobertura nueva del fix de fuga de fifoError en los 3 endpoints de
// escritura — antes devolvían (err as Error).message crudo del motor FIFO.
// getHistoricalPriceEur se mockea para no depender de red. El router se
// importa dinámicamente DESPUÉS de fijar DATABASE_URL (ver el comentario
// detallado en modules/csv/confirmImport.test.ts).
const { getHistoricalPriceEurMock } = vi.hoisted(() => ({
  getHistoricalPriceEurMock: vi.fn(() => Promise.resolve(100)),
}));
vi.mock('../../modules/prices/binance', () => ({
  getHistoricalPriceEur: getHistoricalPriceEurMock,
}));

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
let walletId: string;

describe('routes/transactions — escritura', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });

    const wallet = await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet write test', 'hardware') RETURNING id`);
    walletId = wallet.rows[0].id;

    const { default: router } = await import('./transactionsWrite');
    app = express();
    app.use(express.json());
    app.use('/api/transactions', router);
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('POST /manual crea la transacción y devuelve el resultado real del motor FIFO', async () => {
    const res = await request(app).post('/api/transactions/manual').send({
      operationType: 'DEPOSIT_CRYPTO',
      asset: 'BTC',
      amount: 1,
      wallet_id: walletId,
      timestamp: '2024-01-01T00:00:00.000Z',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.fifo.lotsCreated).toBeGreaterThanOrEqual(1);
    expect(res.body.fifoError).toBeUndefined();
  });

  it('POST /manual: si el recálculo se deshace por un error de la BD, responde success:false y el aviso, sin resultado FIFO (#703)', async () => {
    const antes = (await pool.query('SELECT count(*)::int AS n FROM fifo_lots')).rows[0].n;
    await pool.query(`ALTER TABLE fifo_lots ADD CONSTRAINT prueba_703_manual CHECK (asset <> 'FALLO')`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await request(app).post('/api/transactions/manual').send({
        operationType: 'DEPOSIT_CRYPTO',
        asset: 'FALLO',
        amount: 1,
        wallet_id: walletId,
        timestamp: '2024-02-01T00:00:00.000Z',
      });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(false);
      expect(res.body.fifo).toBeNull();
      expect(res.body.fifoError).toMatch(/se guardó, pero no se pudo recalcular el FIFO/);
      expect(res.body.fifoError).not.toMatch(/prueba_703/);
    } finally {
      error.mockRestore();
      await pool.query(`ALTER TABLE fifo_lots DROP CONSTRAINT prueba_703_manual`);
    }
    // Los lotes de la ejecución anterior siguen ahí, sin el de la operación nueva.
    expect((await pool.query('SELECT count(*)::int AS n FROM fifo_lots')).rows[0].n).toBe(antes);
    expect((await pool.query(`SELECT count(*)::int AS n FROM fifo_lots WHERE asset = 'FALLO'`)).rows[0].n).toBe(0);
  });

  it('una comisión con importe y sin activo se rechaza con un mensaje que dice qué hacer (#679)', async () => {
    const otra = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Destino write test', 'exchange') RETURNING id`)).rows[0].id;
    const base = { operationType: 'TRANSFER_INTERNAL', asset: 'BTC', amount: 0.1, wallet_id: walletId, destinationWalletId: otra, timestamp: '2024-02-01T00:00:00.000Z' };
    const antes = (await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n;
    const res = await request(app).post('/api/transactions/manual').send({ ...base, feeAmount: 0.001 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Falta el activo de la comisión de red: elígelo o deja la comisión a cero');
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n).toBe(antes);
    // Con su activo, o con la comisión a cero, se guarda.
    expect((await request(app).post('/api/transactions/manual').send({ ...base, feeAmount: 0.001, feeAsset: 'BTC' })).status).toBe(200);
    expect((await request(app).post('/api/transactions/manual').send({ ...base, feeAmount: 0 })).status).toBe(200);
    // Una fila de comisión usa su activo principal.
    expect((await request(app).post('/api/transactions/manual').send({ operationType: 'FEE_NETWORK', asset: 'BTC', feeAmount: 0.0001, wallet_id: walletId, timestamp: '2024-02-02T00:00:00.000Z' })).status).toBe(200);
  });

  it('al editar, la comisión sin activo también se rechaza (#679)', async () => {
    const tx = await pool.query(`SELECT id, destination_wallet_id FROM transactions WHERE operation_type = 'TRANSFER_INTERNAL' LIMIT 1`);
    const res = await request(app).put(`/api/transactions/${tx.rows[0].id}`).send({
      operationType: 'TRANSFER_INTERNAL', asset: 'BTC', amount: 0.1, feeAmount: 0.002, feeAsset: '',
      wallet_id: walletId, destinationWalletId: tx.rows[0].destination_wallet_id, timestamp: '2024-02-01T00:00:00.000Z',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Falta el activo de la comisión de red');
  });

  it('PUT /:id edita la transacción y recalcula FIFO', async () => {
    const tx = await pool.query(`SELECT id FROM transactions WHERE asset = 'BTC' LIMIT 1`);
    const res = await request(app).put(`/api/transactions/${tx.rows[0].id}`).send({
      operationType: 'DEPOSIT_CRYPTO',
      asset: 'BTC',
      amount: 2,
      wallet_id: walletId,
      timestamp: '2024-01-01T00:00:00.000Z',
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.fifo).toBeTruthy();
  });

  it('DELETE /:id solo permite borrar transacciones manuales (403 si no lo es)', async () => {
    const importRes = await pool.query(`INSERT INTO csv_imports (filename, file_hash, exchange) VALUES ('x.csv', 'hash1', 'binance') RETURNING id`);
    const nonManual = await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, manually_added, import_id)
       VALUES ('DEPOSIT_CRYPTO', NOW(), 'ETH', 1, 1, $1, false, $2) RETURNING id`,
      [walletId, importRes.rows[0].id]
    );

    const res = await request(app).delete(`/api/transactions/${nonManual.rows[0].id}`);
    expect(res.status).toBe(403);
  });

  it('PUT /:id: si el recálculo se deshace, la edición queda guardada y responde success:false con el aviso (#703)', async () => {
    const tx = await pool.query(`SELECT id FROM transactions WHERE asset = 'BTC' AND manually_added LIMIT 1`);
    await pool.query(`ALTER TABLE fifo_lots ADD CONSTRAINT prueba_703_put CHECK (false) NOT VALID`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await request(app).put(`/api/transactions/${tx.rows[0].id}`).send({
        operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 3, wallet_id: walletId, timestamp: '2024-01-01T00:00:00.000Z',
      });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(false);
      expect(res.body.fifo).toBeNull();
      expect(res.body.fifoError).toMatch(/se guardó/);
    } finally {
      error.mockRestore();
      await pool.query(`ALTER TABLE fifo_lots DROP CONSTRAINT prueba_703_put`);
    }
    const guardada = await pool.query('SELECT amount FROM transactions WHERE id = $1', [tx.rows[0].id]);
    expect(Number(guardada.rows[0].amount)).toBe(3);
  });

  it('DELETE /:id: si el recálculo falla, no borra la operación y deja lotes y consumos como estaban (#703)', async () => {
    // Estado consistente de partida: compra y venta manuales con su consumo.
    const compra = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY_FIAT', asset: 'ETH', amount: 2, costAmount: 200, costAsset: 'EUR', wallet_id: walletId, timestamp: '2024-03-01T00:00:00.000Z',
    });
    expect(compra.body.success).toBe(true);
    const venta = await request(app).post('/api/transactions/manual').send({
      operationType: 'SELL_FIAT', asset: 'ETH', amount: 1, costAmount: 150, costAsset: 'EUR', wallet_id: walletId, timestamp: '2024-04-01T00:00:00.000Z',
    });
    expect(venta.body.success).toBe(true);
    const ventaId = (await pool.query(`SELECT id FROM transactions WHERE asset = 'ETH' AND operation_type = 'SELL_FIAT'`)).rows[0].id;
    const leer = async () => ({
      lotes: (await pool.query(`SELECT id, asset, quantity_remaining, is_closed FROM fifo_lots ORDER BY id`)).rows,
      consumos: (await pool.query(`SELECT lot_id, consuming_transaction_id, quantity_consumed FROM fifo_lot_consumptions ORDER BY id`)).rows,
    });
    const antes = await leer();
    expect(antes.consumos.length).toBeGreaterThan(0);

    // Cualquier lote nuevo viola la restricción: el recálculo falla siempre.
    await pool.query(`ALTER TABLE fifo_lots ADD CONSTRAINT prueba_703_delete CHECK (false) NOT VALID`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await request(app).delete(`/api/transactions/${ventaId}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(false);
      expect(res.body.fifoError).toMatch(/no se ha borrado/);
      expect(res.body.fifoError).not.toMatch(/prueba_703/);
    } finally {
      error.mockRestore();
      await pool.query(`ALTER TABLE fifo_lots DROP CONSTRAINT prueba_703_delete`);
    }

    expect((await pool.query('SELECT id FROM transactions WHERE id = $1', [ventaId])).rows).toHaveLength(1);
    expect(await leer()).toEqual(antes);
  });

  it('DELETE /:id borra una transacción manual y recalcula FIFO', async () => {
    const tx = await pool.query(`SELECT id FROM transactions WHERE asset = 'BTC' LIMIT 1`);
    const res = await request(app).delete(`/api/transactions/${tx.rows[0].id}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const check = await pool.query('SELECT id FROM transactions WHERE id = $1', [tx.rows[0].id]);
    expect(check.rows).toHaveLength(0);
  });
});
