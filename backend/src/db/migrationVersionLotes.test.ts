import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 045 (#739): versión de los lotes FIFO para validar la caché de eventos del P&L.
const up = readFileSync(path.join(__dirname, 'migrations/045_version_lotes.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/045_version_lotes.sql'), 'utf8');

let testDb: TestDatabase;
let pool: Pool;
const version = async () => (await pool.query(`SELECT version FROM versiones_datos WHERE nombre = 'lotes'`)).rows[0]?.version as string | undefined;
const disparadores = async () => (await pool.query(
  `SELECT tgname FROM pg_trigger WHERE tgname IN ('trg_version_lotes', 'trg_version_consumos') ORDER BY 1`)).rows.map((r: { tgname: string }) => r.tgname);

describe('migración 045: versión de los lotes (#739)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
  });
  afterAll(async () => { await pool.end(); await testDb.teardown(); });

  it('el esquema trae la fila y los dos disparadores, y una sentencia sobre lotes cambia la versión', async () => {
    const v0 = await version();
    expect(v0).toMatch(/^[0-9a-f-]{36}$/);
    expect(await disparadores()).toEqual(['trg_version_consumos', 'trg_version_lotes']);
    await pool.query(`SELECT count(*) FROM fifo_lots`);
    expect(await version()).toBe(v0);
    await pool.query(`DELETE FROM fifo_lots`); // aunque no borre filas, es una escritura del motor
    expect(await version()).not.toBe(v0);
  });

  it('reaplicar la migración es idempotente y no cambia la versión', async () => {
    const v = await version();
    await pool.query(up);
    await pool.query(up);
    expect(await version()).toBe(v);
    expect(await disparadores()).toHaveLength(2);
  });

  it('la reversión quita disparadores y fila sin tocar la versión de transacciones, y se puede volver a subir', async () => {
    const tx = (await pool.query(`SELECT version FROM versiones_datos WHERE nombre = 'transacciones'`)).rows[0].version;
    await pool.query(down);
    expect(await version()).toBeUndefined();
    expect(await disparadores()).toEqual([]);
    expect((await pool.query(`SELECT version FROM versiones_datos WHERE nombre = 'transacciones'`)).rows[0].version).toBe(tx);
    await pool.query(down);
    await pool.query(up);
    expect(await version()).toMatch(/^[0-9a-f-]{36}$/);
    expect(await disparadores()).toHaveLength(2);
  });
});
