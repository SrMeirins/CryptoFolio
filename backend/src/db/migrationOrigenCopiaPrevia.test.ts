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

  it('schema.sql y las migraciones dejan la misma columna y el mismo CHECK', async () => {
    const columna = async (p: Pool) => (await p.query(
      `SELECT data_type, is_nullable FROM information_schema.columns WHERE table_name = 'backup_snapshots' AND column_name = 'origen'`)).rows;
    const restriccion = async (p: Pool) => (await p.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'backup_snapshots_origen_check'`)).rows;
    // La base de pruebas sale de schema.sql; la otra, de schema.sql sin la columna más la migración.
    const otra = await createTestDatabase();
    const p2 = new Pool({ connectionString: otra.connectionString });
    try {
      await p2.query(down);
      await p2.query(up);
      expect(await columna(pool)).toEqual([{ data_type: 'text', is_nullable: 'YES' }]);
      expect(await columna(p2)).toEqual(await columna(pool));
      expect(await restriccion(p2)).toHaveLength(1);
      expect(await restriccion(p2)).toEqual(await restriccion(pool));
    } finally {
      await p2.end();
      await otra.teardown();
    }
  });
});
