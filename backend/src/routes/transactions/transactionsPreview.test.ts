import { describe, expect, it, vi, beforeAll, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// POST /manual/preview no tenía NINGÚN test propio. getHistoricalPriceEur se
// mockea para controlar el precio exacto y verificar la aritmética del
// preview sin depender de red.
const { precioMock } = vi.hoisted(() => ({
  precioMock: vi.fn(() => Promise.resolve(100)),
}));
vi.mock('../../modules/prices/binance', () => ({
  getHistoricalPriceEur: precioMock,
  // La vista previa consulta sin registrar símbolos desconocidos (#551).
  lookupHistoricalPriceEur: precioMock,
}));

let precioInformativo: typeof import('./transactionsPreview').precioInformativo;
let LIMITE_PRECIO_VISTA_PREVIA_MS: number;
let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
let walletId: string;

describe('POST /api/transactions/manual/preview', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });

    const wallet = await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet preview test', 'hardware') RETURNING id`);
    walletId = wallet.rows[0].id;

    const modulo = await import('./transactionsPreview');
    const router = modulo.default;
    precioInformativo = modulo.precioInformativo;
    LIMITE_PRECIO_VISTA_PREVIA_MS = modulo.LIMITE_PRECIO_VISTA_PREVIA_MS;
    app = express();
    app.use(express.json());
    app.use('/api/transactions', router);
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('rechaza sin operationType/timestamp con 400', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send({});
    expect(res.status).toBe(400);
  });

  it('avisa de fecha futura', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 1,
      timestamp: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(res.body.warnings.some((w: string) => w.includes('fecha no puede ser futura'))).toBe(true);
  });

  it('valida el cuerpo con el esquema de la operación (#551): 400 con una cantidad no numérica', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'SELL', asset: 'BTC', amount: 'abc', timestamp: '2024-01-01T00:00:00.000Z',
    });
    expect(res.status).toBe(400);
  });

  it('FORK sin precio histórico (coste 0 por ley)', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'FORK', asset: 'BTC', amount: 1, wallet_id: walletId, timestamp: '2024-01-01T00:00:00.000Z',
    });
    expect(res.body.priceEur).toBeNull();
    expect(res.body.efecto.lotesNuevos).toEqual([{ asset: 'BTC', cantidad: 1, costeBaseEur: 0, precioUnidadEur: 0 }]);
    // Ya no se devuelve la aproximación heredada (#551).
    expect(res.body).not.toHaveProperty('newLot');
    expect(res.body).not.toHaveProperty('affectedLots');
  });

  it('BUY sin lotes previos: el lote nuevo del motor al precio histórico mockeado', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'BUY', asset: 'ETH', amount: 2, wallet_id: walletId, timestamp: '2024-01-01T00:00:00.000Z',
    });
    expect(res.body.priceEur).toBe(100);
    expect(res.body.efecto.lotesNuevos[0]).toMatchObject({ asset: 'ETH', cantidad: 2, costeBaseEur: 200 });
  });

  it('SELL con lote abierto: estima la ganancia/pérdida consumiendo ese lote', async () => {
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, wallet_id)
       VALUES ('BUY', '2024-01-01T00:00:00Z', 'SOL', 10, 10, 'EUR', 100, $1)`,
      [walletId]
    );
    const { runFifoEngine } = await import('../../modules/fifo/engine');
    await runFifoEngine();

    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'SELL', asset: 'SOL', amount: 4, wallet_id: walletId,
      costAsset: 'EUR', costAmount: 60,
      timestamp: '2024-02-01T00:00:00.000Z',
    });

    expect(res.body.efecto.consumos).toHaveLength(1);
    expect(res.body.efecto.consumos[0].cantidad).toBe(4);
    // coste consumido = 100 * (4/10) = 40; ganancia = 60 - 40 = 20
    expect(res.body.estimatedGainLoss).toBeCloseTo(20, 6);
  });

  it('SELL con lotes insuficientes avisa del déficit', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'SELL', asset: 'SOL', amount: 999, wallet_id: walletId,
      timestamp: '2024-02-01T00:00:00.000Z',
    });
    expect(res.body.warnings.some((w: string) => w.includes('Lotes insuficientes'))).toBe(true);
  });

  it('el déficit es el de la fecha de la operación, no el de hoy (#551)', async () => {
    // Antes de la compra del 2024-01-01 no había SOL: falta aunque hoy haya lotes.
    const antes = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'SELL', asset: 'SOL', amount: 4, wallet_id: walletId, costAsset: 'EUR', costAmount: 60,
      timestamp: '2023-06-01T00:00:00.000Z',
    });
    expect(antes.body.warnings.some((w: string) => w.includes('Lotes insuficientes'))).toBe(true);
    // Con una venta posterior que hoy agota los lotes, una anterior con saldo en su fecha no avisa.
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, wallet_id)
       VALUES ('SELL', '2024-03-01T00:00:00Z', 'SOL', 10, 10, 'EUR', 150, $1)`,
      [walletId]
    );
    const { runFifoEngine } = await import('../../modules/fifo/engine');
    await runFifoEngine();
    const enFecha = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'SELL', asset: 'SOL', amount: 4, wallet_id: walletId, costAsset: 'EUR', costAmount: 60,
      timestamp: '2024-02-01T00:00:00.000Z',
    });
    expect(enFecha.body.warnings.some((w: string) => w.includes('Lotes insuficientes'))).toBe(false);
  });

  it('TRANSFER_INTERNAL con origen y destino iguales: sin simular y con el motivo', async () => {
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'TRANSFER_INTERNAL', asset: 'SOL', amount: 1,
      wallet_id: walletId, destinationWalletId: walletId,
      timestamp: '2024-02-01T00:00:00.000Z',
    });
    expect(res.body.efecto).toBeNull();
    expect(res.body.motivoSinEfecto).toMatch(/misma/);
  });

  it('el precio informativo lento no retiene la vista previa: priceEur null y la simulación sigue (#866)', async () => {
    precioMock.mockImplementationOnce(() => new Promise(() => {}));
    const t0 = Date.now();
    const res = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'BUY', asset: 'ETH', amount: 2, wallet_id: walletId, timestamp: '2024-01-01T00:00:00.000Z',
    });
    expect(res.status).toBe(200);
    expect(res.body.priceEur).toBeNull();
    // La simulación del motor se hace igualmente (con el precio que el motor obtiene por su cuenta).
    expect(res.body.efecto).not.toBeNull();
    expect(Date.now() - t0).toBeLessThan(LIMITE_PRECIO_VISTA_PREVIA_MS + 4_000);
  }, 20_000);
});

describe('precioInformativo (#866)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('devuelve el precio si llega a tiempo, y limpia el temporizador', async () => {
    vi.useFakeTimers();
    precioMock.mockResolvedValueOnce(42);
    await expect(precioInformativo('BTC', new Date(), 1000)).resolves.toBe(42);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('devuelve null si la consulta no llega en el límite', async () => {
    vi.useFakeTimers();
    precioMock.mockImplementationOnce(() => new Promise(() => {}));
    const r = precioInformativo('BTC', new Date(), 1000);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(r).resolves.toBeNull();
  });

  it('devuelve null si la consulta falla o da un precio no positivo', async () => {
    precioMock.mockRejectedValueOnce(new Error('red'));
    await expect(precioInformativo('BTC', new Date(), 1000)).resolves.toBeNull();
    precioMock.mockResolvedValueOnce(0);
    await expect(precioInformativo('BTC', new Date(), 1000)).resolves.toBeNull();
  });
});
