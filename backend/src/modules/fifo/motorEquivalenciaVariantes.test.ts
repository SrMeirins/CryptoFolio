import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { extras, historialSintetico, insertar, precargarCache, volcado } from '../../test/motorSintetico';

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
// test y restaurando los ficheros. Tolerancia: la de motorEquivalencia.test.ts. Que el
// motor nuevo no pida al proveedor lo que ya está en la caché lo comprueba
// preciosMotorCache.test.ts.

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
      await precargarCache(db, ops);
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
});
