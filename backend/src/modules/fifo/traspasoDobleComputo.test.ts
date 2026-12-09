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

async function tx(f: { op: string; ts: string; asset: string; amount: number; cost?: number; wallet: string; dest?: string; feeAsset?: string; fee?: number; hash?: string }) {
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, fee_asset, fee_amount, wallet_id, destination_wallet_id, destination_pending, account, tx_hash)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8, $9, $10, $11, FALSE, 'Spot', $12)`,
    [randomUUID(), f.op, f.ts, f.asset, f.amount, f.cost ? 'EUR' : null, f.cost ?? null, f.feeAsset ?? null, f.fee ?? null, f.wallet, f.dest ?? null, f.hash ?? null],
  );
}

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

  it('la retirada sin destino deja el depósito como entrada nueva', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    await db.query(
      `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, wallet_id, destination_pending, account)
       VALUES ($1, 'WITHDRAW', '2024-02-01T10:00:00Z', 'AAA', 1, 1, $2, TRUE, 'Spot')`, [randomUUID(), W.origen]);
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:05:00Z', asset: 'AAA', amount: 1, wallet: W.destino });
    const r = await runFifoEngine();
    expect(r.pendingWithdrawals).toBe(1);
    expect((await abierto(W.origen, 'AAA')).q).toBeCloseTo(1, 12);
    expect((await abierto(W.destino, 'AAA')).q).toBeCloseTo(1, 12);
  });

  it('el depósito emparejado no cuenta como capital aportado; el suelto sí', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:05:00Z', asset: 'AAA', amount: 1, wallet: W.destino });
    await tx({ op: 'DEPOSIT_CRYPTO', ts: '2024-03-01T10:00:00Z', asset: 'BBB', amount: 3, wallet: W.destino });
    const flujos = (await loadCapitalFlows()).filter(f => f.asset !== 'EUR');
    expect(flujos).toEqual([expect.objectContaining({ asset: 'BBB', quantity: 3, kind: 'capital' })]);
  });
});
