import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Base de datos real y vacía (#739), sin tocar el backend compartido: sin
// operaciones, el P&L responde 200 con lista vacía en lugar de 404 o 500.
let testDb: TestDatabase;
let app: import('express').Express;

describe('P&L con la base vacía (#739)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    app = (await import('../app')).default;
  });
  afterAll(async () => { if (testDb) await testDb.teardown(); });

  const hoy = () => new Date().toISOString().slice(0, 10);

  it('/days responde 200 con days vacío', async () => {
    const res = await request(app).get(`/api/v1/pnl/days?dates=${hoy()}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ currency: 'EUR', days: [] });
  });

  it('/daily responde 200 con days vacío y un refresco incremental también', async () => {
    const res = await request(app).get('/api/v1/pnl/daily');
    expect(res.status).toBe(200);
    expect(res.body.days).toEqual([]);
    const inc = await request(app).get('/api/v1/pnl/daily').query({ since: hoy(), serie: res.body.serie });
    expect(inc.status).toBe(200);
    expect(inc.body.days).toEqual([]);
  });
});
