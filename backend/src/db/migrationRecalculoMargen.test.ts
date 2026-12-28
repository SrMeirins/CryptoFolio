import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 043 (#847): con devoluciones de margen guardadas, deja el
// recálculo pendiente para que el motor aplique el criterio nuevo. Datos sintéticos.
const up = readFileSync(path.join(__dirname, 'migrations/043_recalculo_margen_sin_lotes.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/043_recalculo_margen_sin_lotes.sql'), 'utf8');

let testDb: TestDatabase;
let pool: Pool;
let walletId: string;

const marca = async () => (await pool.query(`SELECT value FROM app_config WHERE key = 'fifo_recalculo_pendiente'`)).rows[0]?.value as string | undefined;
const operacion = (op: string) => pool.query(
  `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id)
   VALUES ($1::operation_type, '2024-05-01T10:00:00Z', 'SINT', 1, 1, $2)`, [op, walletId]);

describe('migración 043_recalculo_margen_sin_lotes', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Migración 043', 'hardware') RETURNING id`)).rows[0].id;
  }, 30000);
  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('sin devoluciones de margen no pide recálculo', async () => {
    await pool.query(`DELETE FROM app_config WHERE key = 'fifo_recalculo_pendiente'`);
    await operacion('MARGIN_BORROW');
    await pool.query(up);
    expect(await marca()).toBeUndefined();
  });

  it('con una devolución de margen deja el recálculo pendiente, con un valor nuevo cada vez', async () => {
    await operacion('MARGIN_REPAY');
    await pool.query(up);
    const primera = await marca();
    expect(primera).toBeDefined();
    await pool.query(up);
    expect(await marca()).not.toBe(primera);
  });

  it('la reversión no toca la marca ni los datos', async () => {
    const antes = await marca();
    const ops = (await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n;
    await pool.query(down);
    expect(await marca()).toBe(antes);
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n).toBe(ops);
  });
});
