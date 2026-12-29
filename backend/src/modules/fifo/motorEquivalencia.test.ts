import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Equivalencia del motor (#737): un historial sintético grande y determinista,
// con todos los tipos de operación que mueven lotes, da exactamente los mismos
// lotes, consumos, déficits y resultado fiscal que el motor anterior, que
// generó la instantánea `__snapshots__/motorEquivalencia.json` antes del cambio.
// Los importes se comparan redondeados a 9 decimales: el motor anterior releía
// cada lote de la BD (NUMERIC(38,18)) y el actual lo mantiene en memoria.

/** Precio del día determinista por activo y día; algunos días sin precio. */
function precioDia(asset: string, fecha: Date): number | null {
  const base: Record<string, number> = { BTC: 30000, ETH: 2000, BNB: 300, SOL: 50, USDT: 0.92, ADA: 0.4, DOT: 6 };
  const dia = Math.floor(fecha.getTime() / 86_400_000);
  if (asset === 'DOT' && dia % 7 === 0) return null;
  const b = base[asset] ?? 1;
  return b * (1 + 0.2 * Math.sin(dia / 17 + asset.length));
}

vi.mock('../prices/binance', () => ({
  getHistoricalPriceEur: vi.fn((asset: string, fecha: Date) => Promise.resolve(asset === 'EUR' ? 1 : precioDia(asset, fecha))),
}));
vi.mock('../prices/momento', () => ({
  getPrecioMomentoEur: vi.fn((asset: string, instante: Date) => {
    if (asset === 'EUR') return Promise.resolve({ precio: 1, fuente: '1m' });
    const p = precioDia(asset, instante);
    if (p === null) return Promise.resolve(null);
    const minuto = Math.floor(instante.getTime() / 60_000);
    // Uno de cada cinco, del día; el resto, del minuto con un pequeño desvío.
    return Promise.resolve(minuto % 5 === 0 ? { precio: p, fuente: '1d' } : { precio: p * (1 + (minuto % 13) / 1000), fuente: '1m' });
  }),
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('./engine')['runFifoEngine'];
const wallets: Record<string, string> = {};

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  ({ runFifoEngine } = await import('./engine'));
  for (const r of (await db.query(`SELECT id, name FROM wallets`)).rows as { id: string; name: string }[]) wallets[r.name] = r.id;
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

/** Generador pseudoaleatorio con semilla (mulberry32). */
function aleatorio(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Op {
  tipo: string; ts: Date; asset: string; amount: number; amountNet?: number;
  costAsset?: string | null; costAmount?: number | null; precio?: number | null;
  feeAsset?: string | null; feeAmount?: number | null;
  incluidaAsset?: string | null; incluidaAmount?: number | null;
  wallet: string; destino?: string | null; pendiente?: boolean; enlazada?: number; justificada?: boolean;
}

/** Id determinista de la operación `i`, para que la instantánea no dependa de uuids aleatorios. */
const idDe = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

/** Historial sintético de unos 14 meses: recompensas diarias y todo tipo de disposiciones. */
function historialSintetico(): Op[] {
  const rnd = aleatorio(737);
  const ops: Op[] = [];
  const inicio = Date.UTC(2023, 0, 1, 9, 0, 0);
  const r = (n: number, d = 6) => Math.round(n * 10 ** d) / 10 ** d;
  const spot = 'Binance Spot', estrategia = 'Binance Strategy', staking = 'Binance Staking', margen = 'Binance Cross Margin', externa = 'Wallets externas';
  for (let dia = 0; dia < 420; dia++) {
    const ts = (h: number, m = 0, s = 0) => new Date(inicio + dia * 86_400_000 + h * 3_600_000 + m * 60_000 + s * 1000);
    // Recompensas diarias de ETH y SOL en staking, unas sin precio propio y otras con él.
    ops.push({ tipo: 'STAKING_REWARD', ts: ts(1, 7), asset: 'ETH', amount: r(0.001 + rnd() * 0.002, 8), precio: dia % 3 === 0 ? null : r(1900 + rnd() * 200, 2), wallet: staking });
    ops.push({ tipo: 'STAKING_REWARD', ts: ts(1, 8), asset: 'SOL', amount: r(0.01 + rnd() * 0.02, 8), wallet: staking });
    if (dia % 7 === 0) {
      ops.push({ tipo: 'BUY', ts: ts(10, 3, 11), asset: 'BTC', amount: r(0.01 + rnd() * 0.05), costAsset: 'EUR', costAmount: r(300 + rnd() * 1500, 2), feeAsset: 'BNB', feeAmount: r(0.001 + rnd() * 0.002), wallet: spot });
      ops.push({ tipo: 'BUY', ts: ts(10, 1), asset: 'BNB', amount: r(0.2 + rnd() * 0.4), costAsset: 'EUR', costAmount: r(60 + rnd() * 100, 2), feeAsset: 'BNB', feeAmount: 0.0002, wallet: spot });
      ops.push({ tipo: 'BUY', ts: ts(11), asset: 'ETH', amount: r(0.1 + rnd() * 0.5), costAsset: 'EUR', costAmount: r(200 + rnd() * 800, 2), incluidaAsset: 'EUR', incluidaAmount: 1.5, wallet: spot });
    }
    if (dia % 11 === 3) {
      // Permuta BTC→ETH con comisión en BNB y otra comisión de la orden enlazada.
      ops.push({ tipo: 'BUY_CRYPTO', ts: ts(12, 30, 5), asset: 'ETH', amount: r(0.2 + rnd() * 0.3), costAsset: 'BTC', costAmount: r(0.01 + rnd() * 0.01), feeAsset: 'BNB', feeAmount: 0.001, wallet: spot });
      ops.push({ tipo: 'FEE_EXCHANGE', ts: ts(12, 30, 5), asset: 'SOL', amount: 0.01, feeAsset: 'SOL', feeAmount: 0.01, wallet: spot, enlazada: ops.length - 1 });
    }
    if (dia % 13 === 5) ops.push({ tipo: 'SELL', ts: ts(15, 2), asset: 'ETH', amount: r(0.1 + rnd() * 0.4), costAsset: 'EUR', costAmount: r(200 + rnd() * 600, 2), feeAsset: 'ETH', feeAmount: 0.0005, wallet: spot });
    if (dia % 17 === 8) ops.push({ tipo: 'SELL_CRYPTO', ts: ts(16, 45), asset: 'BTC', amount: r(0.005 + rnd() * 0.02), costAsset: 'USDT', costAmount: r(150 + rnd() * 500, 2), feeAsset: 'USDT', feeAmount: 0.2, wallet: spot });
    if (dia % 19 === 2) ops.push({ tipo: 'TRANSFER_INTERNAL', ts: ts(17), asset: 'ETH', amount: r(0.05 + rnd() * 0.2), feeAsset: 'ETH', feeAmount: 0.0004, wallet: staking, destino: spot });
    if (dia % 23 === 9) ops.push({ tipo: 'TRANSFER_INTERNAL', ts: ts(17, 20), asset: 'BTC', amount: r(0.01 + rnd() * 0.02), feeAsset: 'BNB', feeAmount: 0.0005, wallet: spot, destino: estrategia });
    if (dia % 29 === 4) ops.push({ tipo: 'WITHDRAW', ts: ts(18), asset: 'SOL', amount: r(0.1 + rnd() * 0.2), feeAsset: 'SOL', feeAmount: 0.001, wallet: staking, destino: externa });
    if (dia % 31 === 6) ops.push({ tipo: 'WITHDRAW', ts: ts(18, 30), asset: 'ETH', amount: 0.01, wallet: spot, pendiente: true });
    if (dia % 37 === 10) {
      ops.push({ tipo: 'MARGIN_BORROW', ts: ts(19), asset: 'USDT', amount: 100, wallet: margen });
      ops.push({ tipo: 'MARGIN_REPAY', ts: new Date(ts(19).getTime() + 3 * 86_400_000), asset: 'USDT', amount: 100.37, feeAsset: 'BNB', feeAmount: 0.0001, wallet: margen });
    }
    if (dia % 41 === 12) ops.push({ tipo: 'GIFT_SENT', ts: ts(20), asset: 'BTC', amount: 0.002, wallet: estrategia });
    if (dia % 43 === 14) ops.push({ tipo: 'LOST', ts: ts(20, 30), asset: 'SOL', amount: 0.05, wallet: staking, justificada: dia % 2 === 0 });
    if (dia % 47 === 15) ops.push({ tipo: 'AIRDROP', ts: ts(21), asset: 'DOT', amount: 5, wallet: spot });
    if (dia % 53 === 16) ops.push({ tipo: 'FORK', ts: ts(21, 10), asset: 'ADA', amount: 30, wallet: spot });
    if (dia % 59 === 17) ops.push({ tipo: 'DEPOSIT_CRYPTO', ts: ts(22), asset: 'DOT', amount: 3, wallet: spot });
    if (dia % 61 === 18) ops.push({ tipo: 'FEE_NETWORK', ts: ts(22, 15), asset: 'BNB', amount: 0.003, feeAsset: 'BNB', feeAmount: 0.003, wallet: spot });
    // Permuta sin lotes previos del activo pagado: lote sintético; y venta sin saldo: déficit.
    if (dia === 100) ops.push({ tipo: 'BUY_CRYPTO', ts: ts(13), asset: 'BTC', amount: 0.01, costAsset: 'ADA', costAmount: 500, wallet: estrategia });
    if (dia === 200) ops.push({ tipo: 'SELL', ts: ts(13), asset: 'DOT', amount: 50, costAsset: 'EUR', costAmount: 250, wallet: estrategia });
    if (dia % 67 === 20) ops.push({ tipo: 'SELL', ts: ts(14), asset: 'SOL', amount: r(0.2 + rnd() * 0.3), wallet: staking });
  }
  return ops;
}

async function insertar(ops: Op[]): Promise<void> {
  await db.query('DELETE FROM fifo_lot_consumptions');
  await db.query('DELETE FROM fifo_lots');
  await db.query('DELETE FROM transactions');
  for (let i = 0; i < ops.length; i++) {
    const o = ops[i];
    await db.query(
      `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, price_per_unit,
         fee_asset, fee_amount, included_fee_asset, included_fee_amount, wallet_id, destination_wallet_id, destination_pending,
         linked_tx_id, perdida_justificada, account)
       VALUES ($1, $2::operation_type, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, 'Spot')`,
      [idDe(i), o.tipo, o.ts, o.asset, o.amount, o.amountNet ?? o.amount, o.costAsset ?? null, o.costAmount ?? null, o.precio ?? null,
        o.feeAsset ?? null, o.feeAmount ?? null, o.incluidaAsset ?? null, o.incluidaAmount ?? null, wallets[o.wallet],
        o.destino ? wallets[o.destino] : null, o.pendiente ?? false, o.enlazada !== undefined ? idDe(o.enlazada) : null, o.justificada ?? false],
    );
  }
}

/** Lotes, consumos, déficits y precios de rendimientos, sin uuids ni marcas de tiempo de la ejecución. */
async function volcado(): Promise<string[]> {
  const q = async (sql: string) => (await db.query(sql)).rows.map(r => Object.values(r).map(v => (v instanceof Date ? v.toISOString() : v === null ? '' : String(v))).join('|'));
  return [
    ...await q(`SELECT 'L' AS k, l.open_transaction_id, l.asset, w.name, l.opened_at, round(l.quantity_original, 9) AS c2, round(l.quantity_remaining, 9) AS c3,
                       round(l.cost_basis_eur, 9) AS c4, round(l.price_per_unit_eur, 9) AS c5, round(l.fee_eur, 9) AS c6, round(l.usd_per_eur, 9) AS c7,
                       l.is_closed, l.por_deficit, o.open_transaction_id AS origen
                FROM fifo_lots l JOIN wallets w ON w.id = l.wallet_id LEFT JOIN fifo_lots o ON o.id = l.origin_lot_id
                ORDER BY 2, 3, 4, 5, 6, 7, 8`),
    ...await q(`SELECT 'C' AS k, c.consuming_transaction_id, l.open_transaction_id AS lote_tx, l.asset, w.name, l.opened_at, round(c.quantity_consumed, 9) AS c8,
                       round(c.cost_basis_consumed_eur, 9) AS c9, round(c.proceeds_eur, 9) AS c10, round(c.gain_loss_eur, 9) AS c11, c.fiscal_event_type,
                       c.consumed_at, c.valoracion, round(c.valor_entregado_eur, 9) AS c12, round(c.valor_recibido_eur, 9) AS c13
                FROM fifo_lot_consumptions c JOIN fifo_lots l ON l.id = c.lot_id JOIN wallets w ON w.id = l.wallet_id
                ORDER BY 2, 3, 4, 5, 6, 7, 8, 9, 11`),
    ...await q(`SELECT 'S' AS k, transaction_id, asset, round(requested, 9) AS c14, round(missing, 9) AS c15, efecto_fiscal FROM fifo_shortfalls ORDER BY 2, 3, 4, 5`),
    ...await q(`SELECT 'P' AS k, transaction_id, asset FROM fifo_sin_precio ORDER BY 2, 3`),
    ...await q(`SELECT 'T' AS k, id, round(price_per_unit, 9) AS c16 FROM transactions WHERE price_per_unit IS NOT NULL ORDER BY 2`),
  ];
}

describe('motor FIFO: equivalencia con el motor anterior (#737)', () => {
  it('el historial sintético da los mismos lotes, consumos y resultado fiscal', async () => {
    const ops = historialSintetico();
    expect(ops.length).toBeGreaterThan(1000);
    await insertar(ops);
    const r = await runFifoEngine();
    const resumen = {
      lotsCreated: r.lotsCreated, lotsConsumed: r.lotsConsumed,
      totalGainEur: r.totalGainEur.toFixed(6), totalLossEur: r.totalLossEur.toFixed(6), totalNoComputableEur: r.totalNoComputableEur.toFixed(6),
      errors: r.errors.length, warnings: r.warnings.length, pendingWithdrawals: r.pendingWithdrawals,
      shortfalls: r.shortfalls.length, comisionesMayores: r.comisionesMayores.length, operacionesSinPrecio: r.operacionesSinPrecio.length,
    };
    await expect(JSON.stringify({ resumen, filas: await volcado() }, null, 1)).toMatchFileSnapshot('./__snapshots__/motorEquivalencia.json');
  }, 120_000);
});
