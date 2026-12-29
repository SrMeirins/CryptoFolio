import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { historialSintetico, insertar, volcado, type Op } from '../../test/motorSintetico';

// Equivalencia del motor (#737) con los ajustes que cambian el cálculo y con
// la caché de precios de la BD. Mismo historial sintético que
// motorEquivalencia.test.ts más operaciones que allí no salen: traspasos
// emparejados (#681) de los tres niveles, comisión mayor que lo cobrado (#704),
// BUY_FIAT y SELL_FIAT (también fiat→cripto con comisión en un tercer activo) y
// comisión incluida pagada en cripto. Se recalcula con cuatro combinaciones de
// «déficit con coste 0» (#709) y «comisión de red al coste» (#532).
//
// Precios: parte están en price_cache (del día) y en price_momento (del
// momento) antes de recalcular. El precio del día simulado lee price_cache
// antes que la fórmula, como el proveedor real, y el del momento es el real
// (momento.ts) sin velas: price_momento o, si no, el del día con fuente «1d».
// Así el motor anterior y el nuevo ven los mismos precios y el nuevo pasa por
// su lectura de la caché (leerCacheBd).
//
// Generación de `__snapshots__/motorEquivalenciaVariantes.json`: con el motor
// de de4343f7 (anterior a #737), sacando backend/src/modules/fifo y
// prices/binance.ts de ese commit sobre este worktree, ejecutando solo el
// primer test (el segundo comprueba la caché del motor nuevo y allí falla) y
// restaurando los ficheros. Tolerancia: la de motorEquivalencia.test.ts.

const { precioDia } = vi.hoisted(() => {
  const formula = (asset: string, fecha: Date): number | null => {
    const base: Record<string, number> = { BTC: 30000, ETH: 2000, BNB: 300, SOL: 50, USDT: 0.92, ADA: 0.4, DOT: 6 };
    const dia = Math.floor(fecha.getTime() / 86_400_000);
    if (asset === 'DOT' && dia % 7 === 0) return null;
    return (base[asset] ?? 1) * (1 + 0.2 * Math.sin(dia / 17 + asset.length));
  };
  return {
    formula,
    precioDia: vi.fn(async (asset: string, fecha: Date): Promise<number | null> => {
      if (asset === 'EUR') return 1;
      const { db } = await import('../../db/client');
      const c = await db.query('SELECT price_eur FROM price_cache WHERE asset = $1 AND price_date = $2', [asset, fecha.toISOString().slice(0, 10)]);
      if (c.rows.length > 0) { const p = parseFloat(c.rows[0].price_eur); return p > 0 ? p : null; }
      return formula(asset, fecha);
    }),
  };
});
vi.mock('../prices/binance', () => ({ getHistoricalPriceEur: precioDia }));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('./engine')['runFifoEngine'];
const wallets: Record<string, string> = {};

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  ({ db, pool } = await import('../../db/client'));
  ({ runFifoEngine } = await import('./engine'));
  for (const r of (await db.query(`SELECT id, name FROM wallets`)).rows as { id: string; name: string }[]) wallets[r.name] = r.id;
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

/** Operaciones que el historial base no tiene, en días repartidos por el periodo. */
function extras(): Op[] {
  const inicio = Date.UTC(2023, 0, 1, 9, 0, 0);
  const ts = (dia: number, h: number, m = 0) => new Date(inicio + dia * 86_400_000 + h * 3_600_000 + m * 60_000);
  const spot = 'Binance Spot', staking = 'Binance Staking', bitvavo = 'Bitvavo';
  const ops: Op[] = [];
  for (let dia = 30; dia < 420; dia += 45) {
    // Traspaso emparejado de nivel 1: misma cantidad, llega 30 min después; con comisión registrada.
    ops.push({ tipo: 'WITHDRAW', ts: ts(dia, 8), asset: 'BTC', amount: 0.004, feeAsset: 'BTC', feeAmount: 0.00002, wallet: spot, destino: bitvavo });
    ops.push({ tipo: 'DEPOSIT_CRYPTO', ts: ts(dia, 8, 30), asset: 'BTC', amount: 0.004, wallet: bitvavo });
    // Nivel 2: sin comisión registrada y llega un 0,5 % menos (comisión implícita).
    ops.push({ tipo: 'WITHDRAW', ts: ts(dia + 1, 9), asset: 'ETH', amount: 0.05, wallet: spot, destino: bitvavo });
    ops.push({ tipo: 'DEPOSIT_CRYPTO', ts: ts(dia + 1, 11), asset: 'ETH', amount: 0.04975, wallet: bitvavo });
    // Nivel 0: mismo hash, llega menos de lo que sale y la salida no tiene lotes suficientes la primera vez.
    const hash = `${'a'.repeat(60)}${String(dia).padStart(4, '0')}`;
    ops.push({ tipo: 'WITHDRAW', ts: ts(dia + 2, 10), asset: 'SOL', amount: dia === 30 ? 50 : 0.2, wallet: staking, destino: bitvavo, hash });
    ops.push({ tipo: 'DEPOSIT_CRYPTO', ts: ts(dia + 2, 10, 20), asset: 'SOL', amount: dia === 30 ? 49.5 : 0.198, wallet: bitvavo, hash });
    // Comisión en lo vendido mayor que lo cobrado (#704).
    ops.push({ tipo: 'SELL', ts: ts(dia + 3, 12), asset: 'ETH', amount: 0.001, costAsset: 'EUR', costAmount: 0.5, feeAsset: 'ETH', feeAmount: 0.002, wallet: spot });
    // Compra y venta con EUR registradas como *_FIAT, y venta de EUR por cripto con comisión en BNB.
    ops.push({ tipo: 'BUY_FIAT', ts: ts(dia + 4, 13), asset: 'BTC', amount: 0.003, costAsset: 'EUR', costAmount: 90, feeAsset: 'EUR', feeAmount: 0.5, wallet: spot });
    ops.push({ tipo: 'SELL_FIAT', ts: ts(dia + 5, 14), asset: 'BTC', amount: 0.001, costAsset: 'EUR', costAmount: 31, wallet: spot });
    ops.push({ tipo: 'SELL_FIAT', ts: ts(dia + 6, 15), asset: 'EUR', amount: 120, costAsset: 'SOL', costAmount: 2.4, feeAsset: 'BNB', feeAmount: 0.001, wallet: spot });
    // Comisión ya incluida en lo pagado, en cripto (USDT).
    ops.push({ tipo: 'BUY', ts: ts(dia + 7, 16), asset: 'ETH', amount: 0.05, costAsset: 'USDT', costAmount: 100, incluidaAsset: 'USDT', incluidaAmount: 0.1, wallet: spot });
  }
  return ops;
}

/** Guarda en la caché de la BD los precios de una de cada tres operaciones, con otro valor que la fórmula. */
async function precargarCache(ops: Op[]): Promise<void> {
  await db.query('DELETE FROM price_cache');
  await db.query('DELETE FROM price_momento');
  for (let i = 0; i < ops.length; i += 3) {
    const o = ops[i];
    for (const a of [o.asset, o.costAsset, o.feeAsset].filter((x): x is string => !!x && x !== 'EUR')) {
      await db.query(
        `INSERT INTO price_cache (asset, price_eur, price_date, source) VALUES ($1, $2, $3, 'binance') ON CONFLICT DO NOTHING`,
        // Uno de cada 7, el centinela «sin precio».
        [a, i % 7 === 0 ? -1 : 37 + (i % 11), o.ts.toISOString().slice(0, 10)]);
      if (i % 2 === 0) {
        await db.query(
          `INSERT INTO price_momento (asset, momento, price_eur, fuente) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
          [a, new Date(Math.floor(o.ts.getTime() / 60_000) * 60_000), 41 + (i % 13), i % 4 === 0 ? '1m' : '1h']);
      }
    }
  }
}

const VARIANTES: Record<string, { comisionRed: string | null; deficitCosteCero: string | null }> = {
  porDefecto: { comisionRed: null, deficitCosteCero: null },
  deficitCosteCero: { comisionRed: null, deficitCosteCero: 'true' },
  comisionAlCoste: { comisionRed: 'coste', deficitCosteCero: null },
  ambas: { comisionRed: 'coste', deficitCosteCero: 'true' },
};

async function ajustes(v: { comisionRed: string | null; deficitCosteCero: string | null }): Promise<void> {
  const { COMISION_RED_KEY, DEFICIT_COSTE_CERO_KEY } = await import('./constants');
  for (const [clave, valor] of [[COMISION_RED_KEY, v.comisionRed], [DEFICIT_COSTE_CERO_KEY, v.deficitCosteCero]] as const) {
    await db.query('DELETE FROM app_config WHERE key = $1', [clave]);
    if (valor !== null) await db.query('INSERT INTO app_config (key, value) VALUES ($1, $2)', [clave, valor]);
  }
}

describe('motor FIFO: equivalencia con el motor anterior, con ajustes y caché de precios (#737)', () => {
  it('las cuatro combinaciones de ajustes dan los mismos lotes, consumos y resultado fiscal', async () => {
    const ops = [...historialSintetico(), ...extras()];
    const salida: Record<string, unknown> = {};
    for (const [nombre, v] of Object.entries(VARIANTES)) {
      await insertar(db, wallets, ops);
      await precargarCache(ops);
      await ajustes(v);
      const r = await runFifoEngine();
      salida[nombre] = {
        resumen: {
          lotsCreated: r.lotsCreated, lotsConsumed: r.lotsConsumed,
          totalGainEur: r.totalGainEur.toFixed(6), totalLossEur: r.totalLossEur.toFixed(6), totalNoComputableEur: r.totalNoComputableEur.toFixed(6),
          errors: r.errors.length, warnings: r.warnings.length, pendingWithdrawals: r.pendingWithdrawals,
          shortfalls: r.shortfalls.length, comisionesMayores: r.comisionesMayores.length, operacionesSinPrecio: r.operacionesSinPrecio.length,
        },
        filas: await volcado(db),
      };
    }
    await ajustes(VARIANTES.porDefecto);
    await expect(JSON.stringify(salida, null, 1)).toMatchFileSnapshot('./__snapshots__/motorEquivalenciaVariantes.json');
  }, 300_000);

  it('los precios que ya están en price_cache no se piden al proveedor (una lectura de la caché para todos)', async () => {
    const ops = [...historialSintetico(), ...extras()];
    await insertar(db, wallets, ops);
    await precargarCache(ops);
    const enCache = new Set((await db.query(`SELECT asset || '|' || price_date AS k FROM price_cache`)).rows.map(r => r.k as string));
    precioDia.mockClear();
    await runFifoEngine();
    const pedidos = precioDia.mock.calls.map(([a, f]) => `${a}|${f.toISOString().slice(0, 10)}`);
    expect(pedidos.length).toBeGreaterThan(0);
    expect(pedidos.filter(k => enCache.has(k))).toEqual([]);
  }, 120_000);
});
