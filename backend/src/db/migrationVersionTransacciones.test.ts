import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 044 (#738): versión de las transacciones para validar cachés.
const up = readFileSync(path.join(__dirname, 'migrations/044_version_transacciones.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/044_version_transacciones.sql'), 'utf8');

let testDb: TestDatabase;
let pool: Pool;

const version = async () => (await pool.query(`SELECT version FROM versiones_datos WHERE nombre = 'transacciones'`)).rows[0]?.version as string;
const existe = async () => (await pool.query(`SELECT to_regclass('versiones_datos') AS t`)).rows[0].t !== null;
const disparadores = async () => (await pool.query(
  `SELECT tgname FROM pg_trigger WHERE tgrelid = 'transactions'::regclass AND tgname LIKE 'trg_version_transacciones%' ORDER BY 1`,
)).rows.map((r: { tgname: string }) => r.tgname);

describe('migración 044: versión de las transacciones (#738)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
  });
  afterAll(async () => {
    await pool.end();
    await testDb.teardown();
  });

  it('el esquema trae la tabla con una fila y los dos disparadores', async () => {
    expect(await version()).toMatch(/^[0-9a-f-]{36}$/);
    expect(await disparadores()).toEqual(['trg_version_transacciones', 'trg_version_transacciones_truncate']);
  });

  it('cada escritura cambia la versión y una consulta de solo lectura, no', async () => {
    const w = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Prueba 738', 'exchange') RETURNING id`)).rows[0].id;
    const v0 = await version();
    await pool.query(`SELECT count(*) FROM transactions`);
    expect(await version()).toBe(v0);
    const id = (await pool.query(
      `INSERT INTO transactions (wallet_id, operation_type, timestamp, asset, amount, amount_net) VALUES ($1, 'BUY', NOW(), 'BTC', 1, 1) RETURNING id`, [w])).rows[0].id;
    const v1 = await version();
    expect(v1).not.toBe(v0);
    await pool.query(`UPDATE transactions SET amount = 2 WHERE id = $1`, [id]);
    const v2 = await version();
    expect(v2).not.toBe(v1);
    await pool.query(`DELETE FROM transactions WHERE id = $1`, [id]);
    const v3 = await version();
    expect(v3).not.toBe(v2);
    await pool.query(`TRUNCATE transactions CASCADE`);
    expect(await version()).not.toBe(v3);
  });

  it('reaplicar la migración es idempotente y no cambia la versión', async () => {
    const v = await version();
    await pool.query(up);
    await pool.query(up);
    expect(await version()).toBe(v);
    expect(await disparadores()).toHaveLength(2);
  });

  it('tras reaplicar la 044, la marca sin_version evita cambiar la versión y sin ella sí (la 044 y schema.sql no divergen)', async () => {
    await pool.query(up);
    const w = (await pool.query(`SELECT id FROM wallets LIMIT 1`)).rows[0].id;
    const id = (await pool.query(
      `INSERT INTO transactions (wallet_id, operation_type, timestamp, asset, amount, amount_net) VALUES ($1, 'BUY', NOW(), 'BTC', 1, 1) RETURNING id`, [w])).rows[0].id;
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const leer = async () => (await cliente.query(`SELECT version FROM versiones_datos WHERE nombre = 'transacciones'`)).rows[0].version as string;
      const v0 = await leer();
      await cliente.query(`SELECT set_config('cryptofolio.sin_version', 'on', true)`);
      await cliente.query(`UPDATE transactions SET price_per_unit = 3 WHERE id = $1`, [id]);
      expect(await leer()).toBe(v0);
      await cliente.query(`SELECT set_config('cryptofolio.sin_version', 'off', true)`);
      await cliente.query(`UPDATE transactions SET price_per_unit = 4 WHERE id = $1`, [id]);
      expect(await leer()).not.toBe(v0);
      await cliente.query('ROLLBACK');
    } finally {
      cliente.release();
    }
  });

  it('la reversión quita tabla, función y disparadores sin tocar las transacciones, y se puede volver a subir', async () => {
    const antes = (await pool.query(`SELECT count(*)::int AS n FROM transactions`)).rows[0].n;
    await pool.query(down);
    expect(await existe()).toBe(false);
    expect(await disparadores()).toEqual([]);
    await pool.query(`INSERT INTO transactions (wallet_id, operation_type, timestamp, asset, amount, amount_net)
      SELECT id, 'BUY', NOW(), 'BTC', 1, 1 FROM wallets LIMIT 1`);
    await pool.query(down); // idempotente
    await pool.query(up);
    expect(await existe()).toBe(true);
    expect(await disparadores()).toHaveLength(2);
    expect((await pool.query(`SELECT count(*)::int AS n FROM transactions`)).rows[0].n).toBe(antes + 1);
  });
});
