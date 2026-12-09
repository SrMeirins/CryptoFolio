import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Comisión de red de una retirada en otro activo (#690): como en la transferencia
// interna (#679), entregar ese activo es una transmisión propia con cualquier
// criterio. Datos sintéticos; precio de mercado fijo de 100 por unidad.
vi.mock('../prices/binance', () => ({
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('./engine')['runFifoEngine'];
const W = { spot: '', fria: '', externa: '' };

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  ({ runFifoEngine } = await import('./engine'));
  W.spot = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  W.externa = (await db.query(`SELECT id FROM wallets WHERE name = 'Wallets externas'`)).rows[0].id;
  W.fria = (await db.query(`INSERT INTO wallets (name, type) VALUES ('Fría sintética', 'hardware') RETURNING id`)).rows[0].id;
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

async function tx(f: { op: string; ts: string; asset: string; amount: number; cost?: number; wallet: string; dest?: string; feeAsset?: string; fee?: number; pending?: boolean }) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, fee_asset, fee_amount, wallet_id, destination_wallet_id, destination_pending, account)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8, $9, $10, $11, $12, 'Spot')`,
    [id, f.op, f.ts, f.asset, f.amount, f.cost ? 'EUR' : null, f.cost ?? null, f.feeAsset ?? null, f.fee ?? null, f.wallet, f.dest ?? null, f.pending ?? false],
  );
  return id;
}

const fiscales = async () => (await db.query(
  `SELECT fl.asset, COUNT(*)::int AS n, SUM(flc.gain_loss_eur)::float AS g
   FROM fifo_lot_consumptions flc JOIN fifo_lots fl ON fl.id = flc.lot_id
   WHERE flc.fiscal_event_type <> 'NONE' GROUP BY fl.asset ORDER BY fl.asset`)).rows;
const abierto = async (wallet: string, asset: string) => (await db.query(
  `SELECT COALESCE(SUM(quantity_remaining), 0)::float AS q, COALESCE(SUM(cost_basis_eur), 0)::float AS c
   FROM fifo_lots WHERE wallet_id = $1 AND asset = $2 AND NOT is_closed`, [wallet, asset])).rows[0];

/** Compra 1 AAA por 50 € y 1 BBB por 30 €. */
async function compras() {
  await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.spot });
  await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'BBB', amount: 1, cost: 30, wallet: W.spot });
}

describe('retirada con comisión de red (#690)', () => {
  it('comisión en otro activo a una wallet externa: consume ese activo y genera su ganancia o pérdida', async () => {
    await compras();
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 1, wallet: W.spot, dest: W.externa, feeAsset: 'BBB', fee: 0.1 });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    expect((await abierto(W.externa, 'AAA')).q).toBeCloseTo(1, 12);
    expect((await abierto(W.spot, 'BBB')).q).toBeCloseTo(0.9, 12);
    expect((await abierto(W.externa, 'BBB')).q).toBeCloseTo(0, 12);
    const f = await fiscales();
    expect(f).toHaveLength(1);
    expect(f[0].asset).toBe('BBB');
    expect(f[0].g).toBeCloseTo(0.1 * 100 - 0.1 * 30, 9);
    const marca = await db.query(`SELECT 1 FROM fifo_lot_consumptions flc JOIN fifo_lots fl ON fl.id = flc.lot_id
      WHERE fl.asset = 'BBB' AND flc.fiscal_event_type <> 'NONE' AND flc.valoracion IS NOT NULL`);
    expect(marca.rowCount).toBe(1);
  });

  it('comisión en otro activo a una wallet propia con «sumar al coste»: sigue siendo transmisión', async () => {
    await db.query(`INSERT INTO app_config (key, value) VALUES ('fifo_comision_red_traspaso', 'coste')`);
    await compras();
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 1, wallet: W.spot, dest: W.fria, feeAsset: 'BBB', fee: 0.1 });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    const f = await fiscales();
    expect(f.map(x => x.asset)).toEqual(['BBB']);
    expect(f[0].g).toBeCloseTo(0.1 * 100 - 0.1 * 30, 9);
    const destino = await abierto(W.fria, 'AAA');
    expect(destino.q).toBeCloseTo(1, 12);
    expect(destino.c).toBeCloseTo(50, 9);
  });

  it('comisión en otro activo sin lotes suficientes: deja el déficit de ese activo', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.spot });
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 1, wallet: W.spot, dest: W.externa, feeAsset: 'BBB', fee: 0.1 });
    const r = await runFifoEngine();
    expect(r.shortfalls.map(s => s.asset)).toEqual(['BBB']);
    expect((await abierto(W.externa, 'AAA')).q).toBeCloseTo(1, 12);
  });

  it('comisión en el mismo activo: sin cambios, la comisión tiene su ganancia o pérdida', async () => {
    await compras();
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 0.99, wallet: W.spot, dest: W.externa, feeAsset: 'AAA', fee: 0.01 });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    expect((await abierto(W.externa, 'AAA')).q).toBeCloseTo(0.99, 12);
    expect((await abierto(W.spot, 'BBB')).q).toBeCloseTo(1, 12);
    const f = await fiscales();
    expect(f.map(x => x.asset)).toEqual(['AAA']);
    expect(f[0].g).toBeCloseTo(0.01 * 100 - 0.01 * 50, 9);
  });

  it('sin comisión: sin efecto fiscal', async () => {
    await compras();
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 1, wallet: W.spot, dest: W.externa });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    expect(await fiscales()).toHaveLength(0);
    expect((await abierto(W.externa, 'AAA')).q).toBeCloseTo(1, 12);
    expect((await abierto(W.spot, 'BBB')).q).toBeCloseTo(1, 12);
  });

  it('comisión en EUR: no abre ni consume lotes', async () => {
    await compras();
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 1, wallet: W.spot, dest: W.externa, feeAsset: 'EUR', fee: 1 });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    expect(await fiscales()).toHaveLength(0);
  });

  it('límite: con destino pendiente la comisión en otro activo no se consume hasta asignar el destino', async () => {
    // Comportamiento fijado, igual que la comisión en el mismo activo: sin destino no se procesa la salida.
    await compras();
    const retirada = await tx({ op: 'WITHDRAW', ts: '2024-02-01T00:00:00Z', asset: 'AAA', amount: 1, wallet: W.spot, feeAsset: 'BBB', fee: 0.1, pending: true });
    const r = await runFifoEngine();
    expect(r.pendingWithdrawals).toBe(1);
    expect(await fiscales()).toHaveLength(0);
    expect((await abierto(W.spot, 'BBB')).q).toBeCloseTo(1, 12);

    await db.query(`UPDATE transactions SET destination_wallet_id = $1, destination_pending = FALSE WHERE id = $2`, [W.externa, retirada]);
    await runFifoEngine();
    expect((await fiscales()).map(x => x.asset)).toEqual(['BBB']);
    expect((await abierto(W.spot, 'BBB')).q).toBeCloseTo(0.9, 12);
  });

  it('límite: si el activo retirado es fiat, la comisión en otro activo no se consume', async () => {
    await compras();
    await tx({ op: 'WITHDRAW', ts: '2024-02-01T00:00:00Z', asset: 'EUR', amount: 10, wallet: W.spot, dest: W.externa, feeAsset: 'BBB', fee: 0.1 });
    await runFifoEngine();
    expect(await fiscales()).toHaveLength(0);
    expect((await abierto(W.spot, 'BBB')).q).toBeCloseTo(1, 12);
  });
});
