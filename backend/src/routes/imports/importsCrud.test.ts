import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Sin precios externos (#359): este test no depende de ellos y no debe salir
// a internet; con el modo sin red los proveedores fallan al instante.
beforeAll(() => { vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true'); });
afterAll(() => { vi.unstubAllEnvs(); });

// importsCrud.ts no tenía test propio — ninguno de los 3 endpoints
// (POST /, GET /, DELETE /:id) tenía cobertura dentro del antiguo
// routes/imports.ts. El router se importa dinámicamente DESPUÉS de fijar
// DATABASE_URL (ver el comentario detallado en confirmImport.test.ts).
const HEADER = 'User ID,Time,Account,Operation,Coin,Change,Remark';
function csv(rows: string[]): string {
  return [HEADER, ...rows].join('\n');
}

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;

describe('routes/imports — CRUD (POST /, GET /, DELETE /:id)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });

    const { default: router } = await import('./importsCrud');
    app = express();
    app.use('/api/imports', router);
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('POST / sin fichero devuelve 400', async () => {
    const res = await request(app).post('/api/imports');
    expect(res.status).toBe(400);
  });

  it('POST / importa un CSV válido y GET / lo lista con sus agregados', async () => {
    const buffer = Buffer.from(csv(['123,2024-06-01 10:00:00,Spot,Withdraw,BTC,-0.5,']), 'utf-8');
    const res = await request(app).post('/api/imports').attach('file', buffer, 'test.csv');

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.newTransactions).toBe(1);

    const list = await request(app).get('/api/imports');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(Number(list.body[0].transaction_count)).toBe(1);
    expect(Number(list.body[0].withdraw_count)).toBe(1);
  });

  it('POST / con el mismo CSV ya importado devuelve 409', async () => {
    const buffer = Buffer.from(csv(['123,2024-06-01 10:00:00,Spot,Withdraw,BTC,-0.5,']), 'utf-8');
    const res = await request(app).post('/api/imports').attach('file', buffer, 'test.csv');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/ya fue importado/);
  });

  it('DELETE /:id: si el recálculo falla, la importación sigue entera, el FIFO como estaba y responde success:false (#703)', async () => {
    const buffer = Buffer.from(csv([
      '123,2024-05-01 10:00:00,Spot,Deposit,EUR,500,',
      '123,2024-05-02 10:00:00,Spot,Buy,BTC,0.01,',
      '123,2024-05-02 10:00:00,Spot,Buy,EUR,-300,',
    ]), 'utf-8');
    const imp = await request(app).post('/api/imports').attach('file', buffer, 'deshacer.csv');
    expect(imp.status).toBe(201);
    const importId = (await pool.query(`SELECT id FROM csv_imports WHERE filename = 'deshacer.csv'`)).rows[0].id;
    // Una operación de otra importación que queda tras deshacer: obliga a recalcular.
    const otra = await pool.query(`INSERT INTO csv_imports (filename, file_hash, exchange) VALUES ('otra.csv', 'hash-703', 'binance') RETURNING id`);
    const wallet = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, wallet_id, import_id)
       VALUES ('BUY', '2024-01-01', 'ETH', 1, 1, 'EUR', 100, $1, $2)`, [wallet, otra.rows[0].id]);
    const antesTx = (await pool.query('SELECT count(*)::int AS n FROM transactions')).rows[0].n;
    const antesLotes = (await pool.query('SELECT id, quantity_remaining FROM fifo_lots ORDER BY id')).rows;

    await pool.query(`ALTER TABLE fifo_lots ADD CONSTRAINT prueba_703_import CHECK (false) NOT VALID`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await request(app).delete(`/api/imports/${importId}`);
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(false);
      expect(res.body.fifoError).toMatch(/no se ha deshecho/);
      expect(res.body.fifoError).not.toMatch(/prueba_703/);
    } finally {
      error.mockRestore();
      await pool.query(`ALTER TABLE fifo_lots DROP CONSTRAINT prueba_703_import`);
    }

    expect((await pool.query('SELECT id FROM csv_imports WHERE id = $1', [importId])).rows).toHaveLength(1);
    expect((await pool.query('SELECT count(*)::int AS n FROM transactions')).rows[0].n).toBe(antesTx);
    expect((await pool.query('SELECT id, quantity_remaining FROM fifo_lots ORDER BY id')).rows).toEqual(antesLotes);

    // Sin la restricción se deshace con normalidad.
    const ok = await request(app).delete(`/api/imports/${importId}`);
    expect(ok.body.success).toBe(true);
    await pool.query('DELETE FROM fifo_lot_consumptions');
    await pool.query('DELETE FROM fifo_lots');
    await pool.query(`DELETE FROM transactions WHERE import_id = $1`, [otra.rows[0].id]);
    await pool.query(`DELETE FROM csv_imports WHERE id = $1`, [otra.rows[0].id]);
  });

  it('DELETE /:id borra el import y sus transacciones asociadas', async () => {
    const list = await request(app).get('/api/imports');
    const importId = list.body[0].id;

    const res = await request(app).delete(`/api/imports/${importId}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const after = await request(app).get('/api/imports');
    expect(after.body).toHaveLength(0);
    const txCheck = await pool.query('SELECT COUNT(*) FROM transactions');
    expect(Number(txCheck.rows[0].count)).toBe(0);
  });
});
