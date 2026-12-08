import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Comisión de red en una transferencia interna (#679): como en una retirada,
// `amount` es lo que llega al destino y la comisión sale aparte del origen.
// Datos sintéticos; precio de mercado fijo de 100 por unidad.
vi.mock('../prices/binance', () => ({
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('./engine')['runFifoEngine'];
const W = { spot: '', funding: '' };

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  ({ runFifoEngine } = await import('./engine'));
  W.spot = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  W.funding = (await db.query(`INSERT INTO wallets (name, type) VALUES ('Subcuenta sintética', 'exchange') RETURNING id`)).rows[0].id;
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
  await db.query(`DELETE FROM app_config WHERE key = 'fifo_comision_red_traspaso'`);
});

async function tx(f: { op: string; ts: string; asset: string; amount: number; cost?: number; wallet: string; dest?: string; feeAsset?: string; fee?: number }) {
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, fee_asset, fee_amount, wallet_id, destination_wallet_id, destination_pending, account)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8, $9, $10, $11, FALSE, 'Spot')`,
    [randomUUID(), f.op, f.ts, f.asset, f.amount, f.cost ? 'EUR' : null, f.cost ?? null, f.feeAsset ?? null, f.fee ?? null, f.wallet, f.dest ?? null],
  );
}

const fiscales = async () => (await db.query(
  `SELECT fl.asset, COUNT(*)::int AS n, SUM(flc.gain_loss_eur)::float AS g
   FROM fifo_lot_consumptions flc JOIN fifo_lots fl ON fl.id = flc.lot_id
   WHERE flc.fiscal_event_type <> 'NONE' GROUP BY fl.asset ORDER BY fl.asset`)).rows;
const abierto = async (wallet: string, asset: string) => (await db.query(
  `SELECT COALESCE(SUM(quantity_remaining), 0)::float AS q, COALESCE(SUM(cost_basis_eur), 0)::float AS c
   FROM fifo_lots WHERE wallet_id = $1 AND asset = $2 AND NOT is_closed`, [wallet, asset])).rows[0];

describe('transferencia interna con comisión de red (#679)', () => {
  it('comisión en el mismo activo: llega la cantidad neta y la comisión tiene su ganancia o pérdida', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.spot });
    await tx({ op: 'TRANSFER_INTERNAL', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 0.99, wallet: W.spot, dest: W.funding, feeAsset: 'AAA', fee: 0.01 });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    const destino = await abierto(W.funding, 'AAA');
    expect(destino.q).toBeCloseTo(0.99, 12);
    expect(destino.c).toBeCloseTo(0.99 * 50, 9);
    expect((await abierto(W.spot, 'AAA')).q).toBeCloseTo(0, 12);
    const f = await fiscales();
    expect(f).toHaveLength(1);
    expect(f[0].asset).toBe('AAA');
    expect(f[0].g).toBeCloseTo(0.01 * 100 - 0.01 * 50, 9); // vende 0,01 a 100 con coste 50
  });

  it('comisión en el mismo activo con «sumar al coste»: sin efecto fiscal y el coste pasa al destino', async () => {
    await db.query(`INSERT INTO app_config (key, value) VALUES ('fifo_comision_red_traspaso', 'coste')`);
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.spot });
    await tx({ op: 'TRANSFER_INTERNAL', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 0.99, wallet: W.spot, dest: W.funding, feeAsset: 'AAA', fee: 0.01 });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    expect(await fiscales()).toHaveLength(0);
    const destino = await abierto(W.funding, 'AAA');
    expect(destino.q).toBeCloseTo(0.99, 12);
    expect(destino.c).toBeCloseTo(50, 9);
  });

  it('comisión en otro activo: se mueve la cantidad completa y la comisión es una transmisión de ese activo', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.spot });
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'BBB', amount: 1, cost: 30, wallet: W.spot });
    await tx({ op: 'TRANSFER_INTERNAL', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 1, wallet: W.spot, dest: W.funding, feeAsset: 'BBB', fee: 0.1 });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    expect((await abierto(W.funding, 'AAA')).q).toBeCloseTo(1, 12);
    expect((await abierto(W.spot, 'BBB')).q).toBeCloseTo(0.9, 12);
    expect((await abierto(W.funding, 'BBB')).q).toBeCloseTo(0, 12);
    const f = await fiscales();
    expect(f).toHaveLength(1);
    expect(f[0].asset).toBe('BBB');
    expect(f[0].g).toBeCloseTo(0.1 * 100 - 0.1 * 30, 9);
  });

  it('comisión en otro activo con «sumar al coste»: sigue siendo transmisión', async () => {
    await db.query(`INSERT INTO app_config (key, value) VALUES ('fifo_comision_red_traspaso', 'coste')`);
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.spot });
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'BBB', amount: 1, cost: 30, wallet: W.spot });
    await tx({ op: 'TRANSFER_INTERNAL', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 1, wallet: W.spot, dest: W.funding, feeAsset: 'BBB', fee: 0.1 });
    await runFifoEngine();
    const f = await fiscales();
    expect(f.map(x => x.asset)).toEqual(['BBB']);
    expect((await abierto(W.funding, 'AAA')).c).toBeCloseTo(50, 9);
  });

  it('sin comisión, la transferencia interna sigue sin efecto fiscal', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.spot });
    await tx({ op: 'TRANSFER_INTERNAL', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 1, wallet: W.spot, dest: W.funding });
    await runFifoEngine();
    expect(await fiscales()).toHaveLength(0);
    expect((await abierto(W.funding, 'AAA')).q).toBeCloseTo(1, 12);
  });
});
