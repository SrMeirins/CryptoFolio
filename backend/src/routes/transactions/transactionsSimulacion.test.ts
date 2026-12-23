import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// «Nueva operación» (#551): el efecto fiscal estimado en el preview es el del
// motor FIFO real (se ejecuta y se deshace), y la validación del servidor
// rechaza cantidades no positivas, fechas inválidas y activos que no existen.

vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

let testDb: TestDatabase;
let pool: Pool;
// El recálculo va en segundo plano (#713): se espera antes de mirar los lotes.
const alDia = async () => (await import('../../modules/fifo/recalculo')).recalculosTerminados();
let app: import('express').Express;
let walletId: string;

const venta = (extra: Record<string, unknown> = {}) => ({
  operationType: 'SELL', asset: 'BTC', amount: 0.5, costAsset: 'EUR', costAmount: 8000,
  wallet_id: walletId, timestamp: '2024-01-01T12:00:00.000Z', ...extra,
});

describe('Nueva operación: simulación y validación (#551)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet simulación', 'hardware') RETURNING id`)).rows[0].id;
    app = (await import('../../app')).default;
    // Compra de 1 BTC por 10.000 EUR: la base de coste de la venta de abajo.
    const compra = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY', asset: 'BTC', amount: 1, costAsset: 'EUR', costAmount: 10000,
      wallet_id: walletId, timestamp: '2023-01-01T12:00:00.000Z',
    });
    expect(compra.status).toBe(200);
    await alDia();
  });

  afterAll(async () => {
    await alDia();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('el efecto fiscal estimado coincide con el que da el motor tras guardar', async () => {
    const preview = await request(app).post('/api/transactions/manual/preview').send(venta());
    expect(preview.status).toBe(200);
    expect(preview.body.estimatedGainLoss).toBeCloseTo(3000, 6);

    const guardada = await request(app).post('/api/transactions/manual').send(venta());
    expect(guardada.status).toBe(200);
    await alDia();
    const real = await pool.query(
      `SELECT SUM(c.gain_loss_eur) AS g FROM fifo_lot_consumptions c
       JOIN transactions t ON t.id = c.consuming_transaction_id WHERE t.operation_type = 'SELL'`);
    expect(Number(real.rows[0].g)).toBeCloseTo(preview.body.estimatedGainLoss, 6);
  });

  it('la simulación no deja rastro: ni transacciones ni lotes nuevos', async () => {
    const antes = await pool.query(`SELECT (SELECT COUNT(*) FROM transactions) AS t, (SELECT COUNT(*) FROM fifo_lot_consumptions) AS c`);
    await request(app).post('/api/transactions/manual/preview').send(venta({ amount: 0.1, costAmount: 1000 }));
    const despues = await pool.query(`SELECT (SELECT COUNT(*) FROM transactions) AS t, (SELECT COUNT(*) FROM fifo_lot_consumptions) AS c`);
    expect(despues.rows[0]).toEqual(antes.rows[0]);
  });

  it('al editar, el preview retira la operación original antes de simular', async () => {
    const id = (await pool.query(`SELECT id FROM transactions WHERE operation_type = 'SELL'`)).rows[0].id;
    const preview = await request(app).post('/api/transactions/manual/preview').send(venta({ editId: id, costAmount: 9000 }));
    expect(preview.body.estimatedGainLoss).toBeCloseTo(4000, 6);
  });

  it('con datos a medias el preview responde sin efecto (no 500)', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send({ operationType: 'SELL', timestamp: '2024-01-01T00:00:00.000Z' });
    expect(res.status).toBe(200);
    await alDia();
    expect(res.body.efecto).toBeNull();
  });

  it.each([
    ['cantidad cero', { amount: 0 }],
    ['cantidad negativa', { amount: -1 }],
    ['fecha inválida', { timestamp: 'ayer por la tarde' }],
    ['coste negativo', { costAmount: -5 }],
    ['símbolo con caracteres raros', { asset: 'BTC; DROP TABLE' }],
  ])('POST /manual rechaza con 400: %s', async (_nombre, cambio) => {
    const res = await request(app).post('/api/transactions/manual').send(venta(cambio));
    expect(res.status).toBe(400);
  });

  it('POST /manual rechaza vender un activo que no existe en la cartera', async () => {
    const res = await request(app).post('/api/transactions/manual').send(venta({ asset: 'ZZZ' }));
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('ZZZ');
  });

  it('una compra de un activo nuevo del catálogo sí se permite (#720)', async () => {
    const res = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY', asset: 'NEWCOIN', amount: 5, costAsset: 'EUR', costAmount: 50, pricePerUnit: 10,
      wallet_id: walletId, timestamp: '2024-02-01T12:00:00.000Z', activoCatalogo: { id: 'new-coin', name: 'New Coin' },
    });
    expect(res.status).toBe(200);
    await alDia();
  });

  // Comisión mayor que lo cobrado (#704): 0,01 BTC de comisión (1 €) en una venta que cobra 0,01 €.
  const ventaDePolvo = () => venta({ amount: 0.001, costAmount: 0.01, feeAsset: 'BTC', feeAmount: 0.01, timestamp: '2024-03-01T12:00:00.000Z' });

  it('la vista previa avisa de la comisión mayor que lo cobrado, con activo y fecha', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send(ventaDePolvo());
    expect(res.status).toBe(200);
    await alDia();
    const aviso = (res.body.warnings as string[]).find(w => w.includes('la comisión supera lo cobrado'));
    expect(aviso).toBeDefined();
    expect(aviso).toContain('BTC, 1 mar 2024');
    expect(res.body.efecto.comisionesMayores).toHaveLength(1);
  });

  it('al terminar el recálculo, los avisos de esa operación se piden por su id (#713)', async () => {
    const res = await request(app).post('/api/transactions/manual').send(ventaDePolvo());
    expect(res.status).toBe(200);
    expect(res.body.recalculando).toBe(true);
    await alDia();
    const avisos = await request(app).get(`/api/fifo/avisos/${res.body.id}`);
    expect(avisos.status).toBe(200);
    expect(avisos.body.avisos).toHaveLength(1);
    expect(avisos.body.avisos[0]).toContain('BTC, 1 mar 2024: la comisión supera lo cobrado');
    // Otra operación no trae los suyos; un id no válido es un 400.
    const otra = await request(app).get('/api/fifo/avisos/00000000-0000-4000-8000-000000000000');
    expect(otra.body).toEqual({ avisos: [] });
    expect((await request(app).get('/api/fifo/avisos/no-es-un-id')).status).toBe(400);
  });
});
