import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 035 (#706): operaciones valoradas sin precio. La base de test se
// crea desde schema.sql, que ya incluye la tabla. Datos sintéticos.
const up = readFileSync(path.join(__dirname, 'migrations/035_fifo_sin_precio.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/035_fifo_sin_precio.sql'), 'utf8');

let testDb: TestDatabase;
let pool: Pool;
let txId: string;
const insert = (asset: string) => pool.query(`INSERT INTO fifo_sin_precio (transaction_id, asset) VALUES ($1, $2)`, [txId, asset]);

describe('migración 035_fifo_sin_precio', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
    const walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Migración 035', 'hardware') RETURNING id`)).rows[0].id;
    txId = (await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id) VALUES ('SELL', NOW(), 'SINT', 1, 1, $1) RETURNING id`,
      [walletId])).rows[0].id;
  });
  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('es idempotente y no repite la misma operación y activo', async () => {
    await pool.query(up);
    await pool.query(up);
    await insert('SINT');
    await expect(insert('SINT')).rejects.toThrow();
    await insert('X'.repeat(100));
    await expect(insert('X'.repeat(101))).rejects.toThrow();
  });

  it('borrar la transacción borra su marca', async () => {
    await pool.query('DELETE FROM transactions WHERE id = $1', [txId]);
    expect((await pool.query('SELECT count(*)::int AS n FROM fifo_sin_precio')).rows[0].n).toBe(0);
  });

  it('la reversión quita la tabla; volver a aplicarla la recrea', async () => {
    await pool.query(down);
    expect((await pool.query(`SELECT to_regclass('fifo_sin_precio') AS t`)).rows[0].t).toBeNull();
    await pool.query(up);
    expect((await pool.query(`SELECT to_regclass('fifo_sin_precio') AS t`)).rows[0].t).toBe('fifo_sin_precio');
  });
});
