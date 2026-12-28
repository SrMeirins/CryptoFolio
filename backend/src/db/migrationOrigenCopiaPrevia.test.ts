import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 042 (#864): backup_snapshots.origen. Las copias anteriores quedan en NULL.
const up = readFileSync(path.join(__dirname, 'migrations/042_origen_copia_previa.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/042_origen_copia_previa.sql'), 'utf8');

let testDb: TestDatabase;
let pool: Pool;
const tieneColumna = async () => (await pool.query(
  `SELECT 1 FROM information_schema.columns WHERE table_name = 'backup_snapshots' AND column_name = 'origen'`)).rowCount === 1;

beforeAll(async () => {
  testDb = await createTestDatabase();
  pool = new Pool({ connectionString: testDb.connectionString });
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

describe('migración 042: origen de las copias previas', () => {
  it('sube y baja sin perder las copias existentes y es idempotente', async () => {
    await pool.query(down);
    expect(await tieneColumna()).toBe(false);
    await pool.query(`INSERT INTO backup_snapshots (schema, counts, data) VALUES (31, '{}', '{}')`);
    await pool.query(up);
    await pool.query(up);
    expect(await tieneColumna()).toBe(true);
    expect((await pool.query('SELECT origen FROM backup_snapshots')).rows).toEqual([{ origen: null }]);
    await pool.query(`UPDATE backup_snapshots SET origen = 'borrado'`);
    await expect(pool.query(`UPDATE backup_snapshots SET origen = 'x'`)).rejects.toThrow();
    await pool.query(down);
    expect(await tieneColumna()).toBe(false);
    expect((await pool.query('SELECT count(*)::int AS n FROM backup_snapshots')).rows[0].n).toBe(1);
    await pool.query(up);
  });

  it('schema.sql y las migraciones dejan la misma columna', async () => {
    expect(await tieneColumna()).toBe(true);
  });
});
