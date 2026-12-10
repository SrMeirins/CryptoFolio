import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Traspaso con su retirada y su depósito registrados (#681): la retirada mueve
// los lotes y el depósito emparejado no abre otro. Datos sintéticos; precio de
// mercado fijo de 100 por unidad.
vi.mock('../prices/binance', () => ({
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('./engine')['runFifoEngine'];
let loadCapitalFlows: typeof import('../pnl/capitalFlows')['loadCapitalFlows'];
const W = { origen: '', destino: '' };

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  ({ runFifoEngine } = await import('./engine'));
  ({ loadCapitalFlows } = await import('../pnl/capitalFlows'));
  W.origen = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  W.destino = (await db.query(`INSERT INTO wallets (name, type) VALUES ('Exchange sintético', 'exchange') RETURNING id`)).rows[0].id;
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

beforeEach(async () => {
  await db.query('DELETE FROM fifo_shortfalls');
  await db.query('DELETE FROM fifo_lot_consumptions');
  await db.query('DELETE FROM fifo_lots');
  await db.query('DELETE FROM transactions');
});

async function tx(f: { op: string; ts: string; asset: string; amount: number; cost?: number; wallet: string; dest?: string; feeAsset?: string; fee?: number; hash?: string; pending?: boolean }) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, fee_asset, fee_amount, wallet_id, destination_wallet_id, destination_pending, account, tx_hash)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8, $9, $10, $11, $13, 'Spot', $12)`,
    [id, f.op, f.ts, f.asset, f.amount, f.cost ? 'EUR' : null, f.cost ?? null, f.feeAsset ?? null, f.fee ?? null, f.wallet, f.dest ?? null, f.hash ?? null, f.pending ?? false],
  );
  return id;
}
const fiscales = async () => (await db.query(
  `SELECT fl.asset, fl.wallet_id, SUM(flc.quantity_consumed)::float AS q, SUM(flc.gain_loss_eur)::float AS g
   FROM fifo_lot_consumptions flc JOIN fifo_lots fl ON fl.id = flc.lot_id
   WHERE flc.fiscal_event_type <> 'NONE' GROUP BY fl.asset, fl.wallet_id`)).rows;

const abierto = async (wallet: string, asset: string) => (await db.query(
  `SELECT COALESCE(SUM(quantity_remaining), 0)::float AS q, COALESCE(SUM(cost_basis_eur), 0)::float AS c, COUNT(*)::int AS n
   FROM fifo_lots WHERE wallet_id = $1 AND asset = $2 AND NOT is_closed`, [wallet, asset])).rows[0];

describe('traspaso con retirada y depósito registrados (#681)', () => {
  it('retirada con destino y depósito emparejado: saldo correcto en ambas wallets y un solo lote', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 2, cost: 100, wallet: W.origen });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 0.99, wallet: W.origen, dest: W.destino, feeAsset: 'AAA', fee: 0.01 });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:30:00Z', asset: 'AAA', amount: 0.99, wallet: W.destino });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    const destino = await abierto(W.destino, 'AAA');
    expect(destino.q).toBeCloseTo(0.99, 12);
    expect(destino.n).toBe(1);
    expect(destino.c).toBeCloseTo(0.99 * 50, 9); // conserva el coste de la compra, no el de mercado
    expect((await abierto(W.origen, 'AAA')).q).toBeCloseTo(1, 12);
  });

  it('transferencia interna con comisión y depósito emparejado', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    await tx({ op: 'TRANSFER_INTERNAL', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 0.99, wallet: W.origen, dest: W.destino, feeAsset: 'AAA', fee: 0.01 });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:05:00Z', asset: 'AAA', amount: 0.99, wallet: W.destino });
    await runFifoEngine();
    expect((await abierto(W.destino, 'AAA')).q).toBeCloseTo(0.99, 12);
    expect((await abierto(W.origen, 'AAA')).q).toBeCloseTo(0, 12);
  });

  it('el depósito emparejado por hash se ignora aunque llegue días después', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino, hash: '0xfeed' });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-08T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.destino, hash: 'FEED' });
    await runFifoEngine();
    expect((await abierto(W.destino, 'AAA')).q).toBeCloseTo(1, 12);
  });

  it('un depósito sin salida emparejada sigue abriendo su lote', async () => {
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.destino });
    await runFifoEngine();
    const destino = await abierto(W.destino, 'AAA');
    expect(destino.q).toBeCloseTo(1, 12);
    expect(destino.c).toBeCloseTo(100, 9);
  });

  it('la retirada pendiente deja el depósito como entrada nueva; al asignarle destino se empareja', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    const retirada = await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, pending: true });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:05:00Z', asset: 'AAA', amount: 1, wallet: W.destino });
    const r = await runFifoEngine();
    expect(r.pendingWithdrawals).toBe(1);
    expect((await abierto(W.origen, 'AAA')).q).toBeCloseTo(1, 12);
    expect((await abierto(W.destino, 'AAA')).q).toBeCloseTo(1, 12);

    await db.query(`UPDATE transactions SET destination_wallet_id = $1, destination_pending = FALSE WHERE id = $2`, [W.destino, retirada]);
    await runFifoEngine();
    expect((await abierto(W.origen, 'AAA')).q).toBeCloseTo(0, 12);
    const destino = await abierto(W.destino, 'AAA');
    expect(destino.q).toBeCloseTo(1, 12);
    expect(destino.c).toBeCloseTo(50, 9);
  });

  it('no depende del orden de alta: el depósito registrado antes que su retirada da lo mismo', async () => {
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:05:00Z', asset: 'AAA', amount: 1, wallet: W.destino });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino });
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    const destino = await abierto(W.destino, 'AAA');
    expect(destino).toEqual({ q: expect.closeTo(1, 12), c: expect.closeTo(50, 9), n: 1 });
  });

  it('salida sin comisión y depósito un 0,5 % menor: la diferencia es comisión de red con su efecto fiscal', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:30:00Z', asset: 'AAA', amount: 0.995, wallet: W.destino });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    const destino = await abierto(W.destino, 'AAA');
    expect(destino.q).toBeCloseTo(0.995, 12);
    expect(destino.n).toBe(1);
    expect(destino.c).toBeCloseTo(0.995 * 50, 9);
    expect((await abierto(W.origen, 'AAA')).q).toBeCloseTo(0, 12);
    const f = await fiscales();
    expect(f).toHaveLength(1);
    expect(f[0].q).toBeCloseTo(0.005, 12);
    expect(f[0].g).toBeCloseTo(0.005 * (100 - 50), 9); // vende 0,005 a 100 con coste 50
  });

  it('salida sin lotes suficientes: el depósito abre lote solo por lo que no se movió, a su precio', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 0.4, cost: 20, wallet: W.origen });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:30:00Z', asset: 'AAA', amount: 1, wallet: W.destino });
    const r = await runFifoEngine();
    expect(r.shortfalls.map(s => s.missing)).toEqual([expect.closeTo(0.6, 12)]); // el déficit del origen sigue avisándose
    const destino = await abierto(W.destino, 'AAA');
    expect(destino.q).toBeCloseTo(1, 12);
    expect(destino.n).toBe(2);
    expect(destino.c).toBeCloseTo(20 + 0.6 * 100, 9); // 0,4 movidas con su coste y 0,6 a mercado
  });

  it('depósito apuntado antes que su retirada: una venta en el destino en ese hueco queda con déficit', async () => {
    // Comportamiento fijado: el traslado ocurre en el instante de la salida.
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T09:30:00Z', asset: 'AAA', amount: 1, wallet: W.destino });
    const venta = await tx({ op: 'SELL', ts: '2024-02-01T09:45:00Z', asset: 'AAA', amount: 0.5, wallet: W.destino });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino });
    const r = await runFifoEngine();
    expect(r.shortfalls.map(s => s.txId)).toEqual([venta]);
    expect((await abierto(W.destino, 'AAA')).q).toBeCloseTo(1, 12);
  });

  it('el depósito emparejado no cuenta como capital aportado; el suelto sí; el del déficit, solo por su lote', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:05:00Z', asset: 'AAA', amount: 1, wallet: W.destino });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-03-01T10:00:00Z', asset: 'BBB', amount: 3, wallet: W.destino });
    // CCC: la salida solo tiene 0,4 y el depósito abre lote por las 0,6 que faltan.
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'CCC', amount: 0.4, cost: 20, wallet: W.origen });
    await tx({ op: 'WITHDRAW', ts: '2024-04-01T10:00:00Z', asset: 'CCC', amount: 1, wallet: W.origen, dest: W.destino });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-04-01T10:05:00Z', asset: 'CCC', amount: 1, wallet: W.destino });
    await runFifoEngine();
    const flujos = (await loadCapitalFlows()).filter(f => f.asset !== 'EUR');
    expect(flujos).toEqual([
      expect.objectContaining({ asset: 'BBB', quantity: 3, kind: 'capital' }),
      expect.objectContaining({ asset: 'CCC', quantity: expect.closeTo(0.6, 12), kind: 'capital' }),
    ]);
  });

  it('mismo hash y diferencia mayor del 1 %: llega lo depositado y la diferencia es comisión con su efecto fiscal', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino, hash: 'h1' });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:30:00Z', asset: 'AAA', amount: 0.9, wallet: W.destino, hash: 'h1' });
    await runFifoEngine();
    expect((await abierto(W.destino, 'AAA')).q).toBeCloseTo(0.9, 12);
    expect((await abierto(W.origen, 'AAA')).q).toBeCloseTo(0, 12);
    const f = await fiscales();
    expect(f[0].q).toBeCloseTo(0.1, 12);
  });

  it('mismo hash y comisión registrada menor que la diferencia: se consumen la registrada y la implícita', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 0.99, wallet: W.origen, dest: W.destino, hash: 'h2', feeAsset: 'AAA', fee: 0.01 });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:30:00Z', asset: 'AAA', amount: 0.97, wallet: W.destino, hash: 'h2' });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    expect((await abierto(W.destino, 'AAA')).q).toBeCloseTo(0.97, 12);
    expect((await abierto(W.origen, 'AAA')).q).toBeCloseTo(0, 12);
    expect((await fiscales())[0].q).toBeCloseTo(0.03, 12);
  });

  describe('retirada con comisión en otro activo y depósito emparejado por hash (#690)', () => {
    const porActivo = async () => Object.fromEntries((await fiscales()).map(f => [f.asset, f]));

    it('se transmiten la comisión implícita en AAA y la registrada en BBB; el depósito no abre lote', async () => {
      await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
      await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'BBB', amount: 1, cost: 30, wallet: W.origen });
      await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino, feeAsset: 'BBB', fee: 0.1, hash: 'h3' });
      await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:30:00Z', asset: 'AAA', amount: 0.99, wallet: W.destino, hash: 'h3' });
      const r = await runFifoEngine();
      expect(r.errors).toEqual([]);
      const f = await porActivo();
      expect(Object.keys(f).sort()).toEqual(['AAA', 'BBB']);
      expect(f.AAA.q).toBeCloseTo(0.01, 12);
      expect(f.AAA.g).toBeCloseTo(0.01 * (100 - 50), 9);
      expect(f.BBB.q).toBeCloseTo(0.1, 12);
      expect(f.BBB.g).toBeCloseTo(0.1 * (100 - 30), 9);
      const destino = await abierto(W.destino, 'AAA');
      expect(destino).toEqual({ q: expect.closeTo(0.99, 12), c: expect.closeTo(0.99 * 50, 9), n: 1 });
      expect((await abierto(W.origen, 'BBB')).q).toBeCloseTo(0.9, 12);
    });

    it('con déficit de AAA en origen: el depósito abre lote solo por lo no movido y BBB se transmite igual', async () => {
      await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 0.5, cost: 25, wallet: W.origen });
      await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'BBB', amount: 1, cost: 30, wallet: W.origen });
      await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino, feeAsset: 'BBB', fee: 0.1, hash: 'h4' });
      await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:30:00Z', asset: 'AAA', amount: 0.99, wallet: W.destino, hash: 'h4' });
      const r = await runFifoEngine();
      // La implícita (0,01) se consume primero; quedan 0,49 para mover de las 0,99.
      expect(r.shortfalls.map(s => s.asset)).toEqual(['AAA']);
      expect(r.shortfalls[0].missing).toBeCloseTo(0.5, 12);
      const destino = await abierto(W.destino, 'AAA');
      expect(destino.q).toBeCloseTo(0.99, 12);
      expect(destino.n).toBe(2);
      expect(destino.c).toBeCloseTo(0.49 * 50 + 0.5 * 100, 9); // 0,49 con su coste y 0,5 a mercado
      const f = await porActivo();
      expect(f.BBB.q).toBeCloseTo(0.1, 12);
      expect(f.BBB.g).toBeCloseTo(0.1 * (100 - 30), 9);
    });
  });
});
