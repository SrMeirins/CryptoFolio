import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Vista previa de una devolución de margen con intereses (#828): lo transmitido
// (ingresosEur) son solo los intereses; el principal (NONE) no cuenta. Precio
// simulado de 100 EUR por unidad. Datos sintéticos.

vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

let testDb: TestDatabase;
let pool: Pool;
const alDia = async () => (await import('../../modules/fifo/recalculo')).recalculosTerminados();
let app: import('express').Express;
let walletId: string;

describe('Simulación de MARGIN_REPAY con intereses (#828)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Margen simulación', 'exchange') RETURNING id`)).rows[0].id;
    app = (await import('../../app')).default;
    for (const op of [
      { operationType: 'BUY', asset: 'BTC', amount: 10, costAsset: 'EUR', costAmount: 500, timestamp: '2024-01-01T12:00:00.000Z' },
      { operationType: 'MARGIN_BORROW', asset: 'BTC', amount: 5, costAsset: 'EUR', costAmount: 500, timestamp: '2024-01-02T12:00:00.000Z' },
    ]) {
      const r = await request(app).post('/api/transactions/manual').send({ ...op, wallet_id: walletId });
      expect(r.status).toBe(200);
      await alDia();
    }
  });

  afterAll(async () => {
    await alDia();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  const repay = (amount: number) => ({ operationType: 'MARGIN_REPAY', asset: 'BTC', amount, wallet_id: walletId, timestamp: '2024-01-03T12:00:00.000Z' });

  it('devolver 6 con 5 de deuda: ingresosEur es el valor de 1 unidad de intereses, no de 6', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send(repay(6));
    expect(res.status).toBe(200);
    const efecto = res.body.efecto;
    expect(efecto.consumos.some((c: { tipoFiscal: string }) => c.tipoFiscal === 'NONE')).toBe(true);
    expect(efecto.ingresosEur).toBeCloseTo(100, 6);
    // Coste y resultado salen de los mismos consumos: ingresos - coste = resultado.
    expect(efecto.ingresosEur - efecto.costeEur).toBeCloseTo(efecto.gananciaPerdidaEur, 6);
  });

  it('devolver solo el principal no transmite nada', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send(repay(5));
    expect(res.body.efecto.ingresosEur).toBe(0);
  });
});
