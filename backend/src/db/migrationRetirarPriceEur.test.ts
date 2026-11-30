import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 032 (#557): retira transactions.price_eur. La base de test se crea
// desde schema.sql, que ya no la incluye. Datos sintéticos.
const up = readFileSync(path.join(__dirname, 'migrations/032_retirar_price_eur.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/032_retirar_price_eur.sql'), 'utf8');

let testDb: TestDatabase;
let pool: Pool;
const existe = async () => (await pool.query(
  `SELECT 1 FROM information_schema.columns WHERE table_name = 'transactions' AND column_name = 'price_eur'`,
)).rows.length === 1;

describe('migración 032_retirar_price_eur', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
  });
  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('una instalación nueva no tiene la columna y la migración es idempotente', async () => {
    expect(await existe()).toBe(false);
    await pool.query(up);
    await pool.query(up);
    expect(await existe()).toBe(false);
  });

  it('la reversión la recrea vacía, sin tocar las operaciones, y se puede reaplicar', async () => {
    const w = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('W557', 'exchange') RETURNING id`)).rows[0].id;
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, price_per_unit, wallet_id)
       VALUES ('BUY', '2026-01-15T10:00:00Z', 'SINT', 2, 2, 3.5, $1)`, [w]);
    await pool.query(down);
    await pool.query(down);
    expect(await existe()).toBe(true);
    const fila = (await pool.query(`SELECT price_eur, price_per_unit::float AS ppu FROM transactions WHERE asset = 'SINT'`)).rows[0];
    expect(fila).toEqual({ price_eur: null, ppu: 3.5 });
    await pool.query(up);
    expect(await existe()).toBe(false);
    expect((await pool.query(`SELECT price_per_unit::float AS ppu FROM transactions WHERE asset = 'SINT'`)).rows[0].ppu).toBe(3.5);
  });
});
