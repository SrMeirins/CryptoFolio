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
let otraId: string;

describe('Simulación de MARGIN_REPAY con intereses (#828)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Margen simulación', 'exchange') RETURNING id`)).rows[0].id;
    app = (await import('../../app')).default;
    otraId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Otra simulación', 'exchange') RETURNING id`)).rows[0].id;
    for (const op of [
      { operationType: 'BUY', asset: 'ETH', amount: 1, costAsset: 'EUR', costAmount: 100, timestamp: '2022-01-01T12:00:00.000Z', wallet_id: otraId },
      { operationType: 'BUY', asset: 'ETH', amount: 1, costAsset: 'EUR', costAmount: 200, timestamp: '2022-06-01T12:00:00.000Z' },
      { operationType: 'BUY', asset: 'BTC', amount: 10, costAsset: 'EUR', costAmount: 500, timestamp: '2024-01-01T12:00:00.000Z' },
      { operationType: 'MARGIN_BORROW', asset: 'BTC', amount: 5, costAsset: 'EUR', costAmount: 500, timestamp: '2024-01-02T12:00:00.000Z' },
    ]) {
      const r = await request(app).post('/api/transactions/manual').send({ wallet_id: walletId, ...op });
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

  // El filtro de NONE afecta a todo tipo de operación, no solo a la devolución de margen.
  it('una venta con reubicación del FIFO global solo transmite lo vendido', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'SELL', asset: 'ETH', amount: 0.5, costAsset: 'EUR', costAmount: 400, wallet_id: walletId, timestamp: '2024-01-01T12:00:00.000Z',
    });
    const efecto = res.body.efecto;
    expect(efecto.consumos.some((c: { tipoFiscal: string }) => c.tipoFiscal === 'NONE')).toBe(true);
    expect(efecto.ingresosEur).toBeCloseTo(400, 6);
    expect(efecto.costeEur).toBeCloseTo(50, 6);
    expect(efecto.gananciaPerdidaEur).toBeCloseTo(350, 6);
  });

  it('un traspaso interno sin comisión no transmite nada', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'TRANSFER_INTERNAL', asset: 'BTC', amount: 2, wallet_id: walletId, destinationWalletId: otraId, timestamp: '2024-01-04T12:00:00.000Z',
    });
    expect(res.status).toBe(200);
    const efecto = res.body.efecto;
    expect(efecto.consumos.length).toBeGreaterThan(0);
    expect(efecto.consumos.every((c: { tipoFiscal: string }) => c.tipoFiscal === 'NONE')).toBe(true);
    expect(efecto.ingresosEur).toBe(0);
    expect(efecto.costeEur).toBe(0);
  });
});
