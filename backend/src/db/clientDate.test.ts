import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// #728: node-postgres convertía DATE en un Date a medianoche local; con
// TZ=Europe/Madrid, 2024-03-10 salía como 2024-03-09T23:00Z. Ahora el DATE se
// lee como la cadena 'YYYY-MM-DD'.

let testDb: TestDatabase;
let cliente: typeof import('./client');
const tzOriginal = process.env.TZ;

beforeAll(async () => {
  process.env.TZ = 'Europe/Madrid';
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  cliente = await import('./client');
}, 30000);

afterAll(async () => {
  await cliente.pool.end();
  await testDb.teardown();
  if (tzOriginal === undefined) delete process.env.TZ;
  else process.env.TZ = tzOriginal;
});

describe('lectura de columnas DATE (#728)', () => {
  it('con TZ=Europe/Madrid devuelve la cadena del día, no un Date', async () => {
    const { rows } = await cliente.db.query("SELECT DATE '2024-03-10' AS d, DATE '2024-10-27' AS e");
    expect(rows[0].d).toBe('2024-03-10');
    expect(rows[0].e).toBe('2024-10-27');
  });

  it('una agregación MIN/MAX sobre DATE conserva el día (first_sale)', async () => {
    const { rows } = await cliente.db.query(
      "SELECT MIN(d) AS primero, MAX(d) AS ultimo FROM (VALUES (DATE '2024-03-10'), (DATE '2024-03-31')) t(d)",
    );
    expect(rows[0].primero).toBe('2024-03-10');
    expect(rows[0].ultimo).toBe('2024-03-31');
  });

  it('no altera los timestamptz', async () => {
    const { rows } = await cliente.db.query("SELECT TIMESTAMPTZ '2024-03-10T12:00:00Z' AS t");
    expect(rows[0].t).toBeInstanceOf(Date);
  });
});
