import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 034 (#684): solo índices para las búsquedas por activo y por
// importación; no cambia datos. Datos sintéticos.
const up = readFileSync(path.join(__dirname, 'migrations/034_indices_busquedas.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/034_indices_busquedas.sql'), 'utf8');

const INDICES = [
  'idx_transactions_asset_upper',
  'idx_transactions_cost_asset_upper',
  'idx_transactions_fee_asset_upper',
  'idx_transactions_import',
];

let testDb: TestDatabase;
let pool: Pool;

const indices = async () => (await pool.query(
  `SELECT indexname FROM pg_indexes WHERE tablename = 'transactions' AND indexname = ANY($1) ORDER BY indexname`,
  [INDICES],
)).rows.map((r: { indexname: string }) => r.indexname);

const filas = async () => (await pool.query(
  `SELECT asset, cost_asset, fee_asset, updated_at FROM transactions ORDER BY asset`,
)).rows;

describe('migración 034_indices_busquedas', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
    const wallet = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, cost_asset, fee_asset, wallet_id)
       VALUES ('BUY_CRYPTO', '2024-05-10T10:00:00Z', 'ada', 10, 10, 'eur', 'Bnb', $1),
              ('BUY_CRYPTO', '2024-05-11T10:00:00Z', 'DOT', 5, 5, 'EUR', NULL, $1)`,
      [wallet],
    );
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('la reversión quita los índices sin tocar los datos', async () => {
    const antes = await filas();
    await pool.query(down);
    expect(await indices()).toEqual([]);
    expect(await filas()).toEqual(antes);
  });

  it('crea los índices, es idempotente y no cambia los datos', async () => {
    const antes = await filas();
    await pool.query(up);
    await pool.query(up);
    expect(await indices()).toEqual([...INDICES].sort());
    expect(await filas()).toEqual(antes);
  });

  it('la búsqueda por activo en mayúsculas usa el índice de expresión', async () => {
    await pool.query('SET enable_seqscan = off');
    const plan = (await pool.query(
      `EXPLAIN SELECT 1 FROM transactions WHERE UPPER(fee_asset) = 'BNB'`,
    )).rows.map((r: { 'QUERY PLAN': string }) => r['QUERY PLAN']).join('\n');
    await pool.query('RESET enable_seqscan');
    expect(plan).toContain('idx_transactions_fee_asset_upper');
  });
});
