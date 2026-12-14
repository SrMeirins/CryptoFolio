import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// db.transaction (#703): un COMMIT que Postgres convierte en ROLLBACK no se da
// por bueno, y un ROLLBACK que falla no tapa el error original ni devuelve
// la conexión rota al pool.

let testDb: TestDatabase;
let cliente: typeof import('./client');

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  cliente = await import('./client');
  await cliente.db.query('CREATE TABLE prueba_transaccion (v int)');
}, 30000);

afterAll(async () => {
  await cliente.pool.end();
  await testDb.teardown();
});

describe('db.transaction (#703)', () => {
  it('falla si el COMMIT responde ROLLBACK porque la transacción estaba abortada', async () => {
    await expect(cliente.db.transaction(async c => {
      await c.query('INSERT INTO prueba_transaccion VALUES (1)');
      // `fn` se traga un error de Postgres: la transacción queda abortada.
      await c.query('SELECT 1/0').catch(() => undefined);
      return 'ok';
    })).rejects.toBeInstanceOf(cliente.TransaccionDeshecha);

    const filas = await cliente.db.query('SELECT count(*)::int AS n FROM prueba_transaccion');
    expect(filas.rows[0].n).toBe(0);
  });

  it('confirma con normalidad cuando no hay errores', async () => {
    await expect(cliente.db.transaction(async c => {
      await c.query('INSERT INTO prueba_transaccion VALUES (2)');
      return 'ok';
    })).resolves.toBe('ok');
    const filas = await cliente.db.query('SELECT count(*)::int AS n FROM prueba_transaccion WHERE v = 2');
    expect(filas.rows[0].n).toBe(1);
  });

  it('si falla el ROLLBACK, conserva el error original y descarta la conexión', async () => {
    const release = vi.fn();
    const query = vi.fn(async (sql: string) => {
      if (sql === 'ROLLBACK') throw new Error('conexión rota en el ROLLBACK');
      return { command: sql, rows: [] };
    });
    const falso = { query, release } as unknown as PoolClient;
    const espia = vi.spyOn(cliente.pool, 'connect').mockImplementationOnce((async () => falso) as never);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(cliente.db.transaction(async () => { throw new Error('error original'); }))
        .rejects.toThrow('error original');
      expect(release).toHaveBeenCalledTimes(1);
      expect(release.mock.calls[0][0]).toBeInstanceOf(Error);
    } finally {
      espia.mockRestore();
      error.mockRestore();
    }
  });

  it('sin fallo en el ROLLBACK, devuelve la conexión al pool sin descartarla', async () => {
    const release = vi.fn();
    const falso = { query: vi.fn(async (sql: string) => ({ command: sql, rows: [] })), release } as unknown as PoolClient;
    const espia = vi.spyOn(cliente.pool, 'connect').mockImplementationOnce((async () => falso) as never);
    try {
      await expect(cliente.db.transaction(async () => { throw new Error('x'); })).rejects.toThrow('x');
      expect(release).toHaveBeenCalledWith(undefined);
    } finally {
      espia.mockRestore();
    }
  });
});
