import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Sin precios externos (#359): este test no depende de ellos y no debe salir
// a internet; con el modo sin red los proveedores fallan al instante.
beforeAll(() => { vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true'); });
afterAll(() => { vi.unstubAllEnvs(); });

// Ninguno de los 6 endpoints de agregación tenía test propio. Se ejecuta el
// motor FIFO real (sin red, no hace falta mockear nada) sobre datos
// sembrados directamente para poblar fifo_lots/fifo_lot_consumptions —
// mismo patrón que modules/fifo/engine.test.ts.
//
// runFifoEngine/el router se importan dinámicamente DENTRO de beforeAll,
// después de fijar DATABASE_URL — nunca como import estático de este
// fichero. db/client.ts lee DATABASE_URL una sola vez al cargarse (crea el
// Pool ahí mismo) y queda cacheado para el resto del proceso; un import
// estático aquí se evalúa durante la fase de recolección de vitest, ANTES
// de que este beforeAll fije DATABASE_URL al valor de test — confirmado
// empíricamente: con el import estático, este test leía y escribía en la
// base de datos real de desarrollo en vez de en la aislada (mismo patrón
// ya documentado en modules/fifo/engine.test.ts).
let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
let walletId: string;

describe('routes/fifo — endpoints de agregación', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });

    const wallet = await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet agregaciones test', 'hardware') RETURNING id`);
    walletId = wallet.rows[0].id;

    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, wallet_id)
       VALUES ('BUY', '2024-01-01T00:00:00Z', 'BTC', 1, 1, 'EUR', 100, $1)`,
      [walletId]
    );
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, wallet_id)
       VALUES ('SELL', '2024-02-01T00:00:00Z', 'BTC', 0.4, 0.4, 'EUR', 60, $1)`,
      [walletId]
    );
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id)
       VALUES ('DEPOSIT_FIAT', '2023-12-01T00:00:00Z', 'EUR', 200, 200, $1)`,
      [walletId]
    );

    const { runFifoEngine } = await import('../../modules/fifo/engine');
    await runFifoEngine();

    // Dos lotes de ETH con coste distinto para la fecha media ponderada (#283).
    // Se siembran tras el motor y sin coste en EUR en la transacción, para no
    // alterar el flujo de EUR que comprueban otros tests.
    for (const [at, price] of [['2024-01-01T00:00:00Z', 100], ['2024-01-31T00:00:00Z', 300]] as const) {
      const tx = await pool.query(
        `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id)
         VALUES ('BUY', $1, 'ETH', 1, 1, $2) RETURNING id`, [at, walletId],
      );
      await pool.query(
        `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, open_transaction_id, opened_at, wallet_id)
         VALUES ('ETH', 1, 1, $1, $1, $2, $3, $4)`, [price, tx.rows[0].id, at, walletId],
      );
    }

    const { default: router } = await import('./fifoAggregations');
    const { default: salesRouter } = await import('./fifoSalesDetail');
    app = express();
    app.use('/api/fifo', router);
    app.use('/api/v1/fifo', salesRouter);
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('GET /summary agrega la ganancia/pérdida realizada por año fiscal', async () => {
    const res = await request(app).get('/api/fifo/summary');
    expect(res.status).toBe(200);
    const year2024 = res.body.find((r: { fiscal_year: number }) => r.fiscal_year === 2024);
    expect(year2024).toBeTruthy();
    expect(Number(year2024.total_gains_eur)).toBeGreaterThan(0);
  });

  it('GET /fiat-balances devuelve el saldo EUR neto de la wallet representante', async () => {
    const res = await request(app).get('/api/fifo/fiat-balances');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('GET /eur-flow calcula depositado/gastado/recibido correctamente', async () => {
    const res = await request(app).get('/api/fifo/eur-flow');
    expect(res.status).toBe(200);
    expect(res.body.deposited).toBe(200);
    expect(res.body.eurSpentBuying).toBe(100);
    expect(res.body.eurReceivedSelling).toBe(60);
    expect(res.body.netInvested).toBe(40);
  });

  it('GET /eur-flow?year= limita al año natural (#520)', async () => {
    const y2023 = await request(app).get('/api/fifo/eur-flow?year=2023');
    expect(y2023.status).toBe(200);
    expect(y2023.body.deposited).toBe(200);
    expect(y2023.body.eurSpentBuying).toBe(0);
    const y2024 = await request(app).get('/api/fifo/eur-flow?year=2024');
    expect(y2024.body.deposited).toBe(0);
    expect(y2024.body.netFromBank).toBe(0);
    expect(y2024.body.eurSpentBuying).toBe(100);
  });

  it.each(['abc', '1999', '2024.5', "2024' OR 1=1"])('GET /eur-flow?year=%s responde 400', async (year) => {
    const res = await request(app).get(`/api/fifo/eur-flow?year=${encodeURIComponent(year)}`);
    expect(res.status).toBe(400);
  });

  it('GET /realized-pnl agrega la ganancia realizada de BTC (compra 100€ por 1, venta 60€ por 0.4 = coste 40€, ganancia 20€)', async () => {
    const res = await request(app).get('/api/fifo/realized-pnl');
    expect(res.status).toBe(200);
    const btc = res.body.byAsset.find((r: { asset: string }) => r.asset === 'BTC');
    expect(btc).toBeTruthy();
    expect(Number(btc.net_pnl)).toBeCloseTo(20, 2);
  });

  it('GET /lots devuelve el lote restante (0.6 BTC) tras la venta parcial', async () => {
    const res = await request(app).get('/api/fifo/lots');
    expect(res.status).toBe(200);
    const btc = res.body.find((r: { asset: string }) => r.asset === 'BTC');
    expect(btc).toBeTruthy();
    expect(Number(btc.quantity)).toBeCloseTo(0.6, 6);
  });

  it('GET /lots incluye la fecha media de apertura ponderada por coste (#283)', async () => {
    const res = await request(app).get('/api/fifo/lots');
    const eth = res.body.find((r: { asset: string }) => r.asset === 'ETH');
    // 1 ene + 3/4 de 30 días (300 € frente a 100 €) = 23 ene 12:00 UTC
    expect(new Date(eth.avg_opened_at).toISOString()).toBe('2024-01-23T12:00:00.000Z');
    const btc = res.body.find((r: { asset: string }) => r.asset === 'BTC');
    expect(new Date(btc.avg_opened_at).toISOString()).toBe('2024-01-01T00:00:00.000Z');
  });

  it('GET /realized-pnl cuadra con el realizado del detalle de ventas de cada activo (#527)', async () => {
    const realizado = (await request(app).get('/api/fifo/realized-pnl')).body.byAsset as { asset: string; net_pnl: string }[];
    expect(realizado.length).toBeGreaterThan(0);
    for (const r of realizado) {
      const detalle = (await request(app).get(`/api/v1/fifo/sales/${r.asset}`)).body;
      expect(detalle.realizedEur).toBeCloseTo(Number(r.net_pnl), 2);
    }
  });

  it('GET /lots incluye el lote abierto más antiguo para la antigüedad (#527)', async () => {
    const eth = (await request(app).get('/api/fifo/lots')).body.find((r: { asset: string }) => r.asset === 'ETH');
    expect(new Date(eth.first_opened_at).toISOString()).toBe('2024-01-01T00:00:00.000Z');
  });

  it('GET /income-by-asset suma lo recibido por activo con su precio al recibirlo (#527)', async () => {
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, price_per_unit, wallet_id) VALUES
       ('STAKING_REWARD', '2024-03-01T00:00:00Z', 'DOT', 2, 2, 5, $1),
       ('STAKING_REWARD', '2024-04-01T00:00:00Z', 'DOT', 1, 1, 6, $1),
       ('AIRDROP', '2024-05-01T00:00:00Z', 'ARB', 10, 10, 0.5, $1)`, [walletId]);
    const res = await request(app).get('/api/fifo/income-by-asset');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.arrayContaining([
      { asset: 'DOT', operations: 2, total_eur: 16 },
      { asset: 'ARB', operations: 1, total_eur: 5 },
    ]));
    expect(res.body.some((r: { asset: string }) => r.asset === 'BTC')).toBe(false);
    await pool.query(`DELETE FROM transactions WHERE operation_type IN ('STAKING_REWARD', 'AIRDROP')`);
  });

  it('GET /realized-by-asset separa ventas, permutas y comisiones y cuadra con /realized-pnl (#527)', async () => {
    // Consumos sintéticos sobre el lote de BTC: una permuta y una comisión de red.
    const lot = (await pool.query(`SELECT id FROM fifo_lots WHERE asset = 'BTC' LIMIT 1`)).rows[0].id;
    const ops = await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id) VALUES
       ('BUY', '2024-03-01T00:00:00Z', 'SOL', 1, 1, $1), ('WITHDRAW', '2024-03-02T00:00:00Z', 'BTC', 0.01, 0.01, $1)
       RETURNING id`, [walletId]);
    await pool.query(
      `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
       VALUES ($1, $2, 0.1, 10, 13, 3, 'GAIN', '2024-03-01T00:00:00Z'), ($1, $3, 0.01, 1, 0.5, -0.5, 'LOSS', '2024-03-02T00:00:00Z')`,
      [lot, ops.rows[0].id, ops.rows[1].id]);
    try {
      const res = await request(app).get('/api/fifo/realized-by-asset');
      expect(res.status).toBe(200);
      const btc = res.body.filter((r: { asset: string }) => r.asset === 'BTC');
      expect(btc).toEqual([
        { asset: 'BTC', categoria: 'comisiones', operations: 1, net_eur: -0.5 },
        { asset: 'BTC', categoria: 'permutas', operations: 1, net_eur: 3 },
        { asset: 'BTC', categoria: 'ventas', operations: 1, net_eur: 20 },
      ]);
      const total = (await request(app).get('/api/fifo/realized-pnl')).body.byAsset.find((r: { asset: string }) => r.asset === 'BTC');
      expect(Number(total.net_pnl)).toBeCloseTo(btc.reduce((s: number, r: { net_eur: number }) => s + r.net_eur, 0), 2);
    } finally {
      await pool.query(`DELETE FROM fifo_lot_consumptions WHERE consuming_transaction_id = ANY($1)`, [ops.rows.map(r => r.id)]);
      await pool.query(`DELETE FROM transactions WHERE id = ANY($1)`, [ops.rows.map(r => r.id)]);
    }
  });

  it('GET /realized-by-asset cuenta la comisión de una transferencia interna como comisión (#679)', async () => {
    const lot = (await pool.query(`SELECT id FROM fifo_lots WHERE asset = 'BTC' LIMIT 1`)).rows[0].id;
    const ops = await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id) VALUES
       ('TRANSFER_INTERNAL', '2024-03-02T00:00:00Z', 'BTC', 0.01, 0.01, $1) RETURNING id`, [walletId]);
    await pool.query(
      `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
       VALUES ($1, $2, 0.01, 1, 0.75, -0.25, 'LOSS', '2024-03-02T00:00:00Z')`, [lot, ops.rows[0].id]);
    try {
      const res = await request(app).get('/api/fifo/realized-by-asset');
      const btc = res.body.filter((r: { asset: string }) => r.asset === 'BTC');
      expect(btc).toContainEqual({ asset: 'BTC', categoria: 'comisiones', operations: 1, net_eur: -0.25 });
      expect(btc.some((r: { categoria: string }) => r.categoria === 'otros')).toBe(false);
    } finally {
      await pool.query(`DELETE FROM fifo_lot_consumptions WHERE consuming_transaction_id = ANY($1)`, [ops.rows.map(r => r.id)]);
      await pool.query(`DELETE FROM transactions WHERE id = ANY($1)`, [ops.rows.map(r => r.id)]);
    }
  });

  it('GET /locked devuelve vacío cuando no hay operaciones de staking/launchpool', async () => {
    const res = await request(app).get('/api/fifo/locked');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});
