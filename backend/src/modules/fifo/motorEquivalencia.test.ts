import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { historialSintetico, insertar, volcado } from '../../test/motorSintetico';

// Equivalencia del motor (#737): un historial sintético grande y determinista,
// con todos los tipos de operación que mueven lotes, da exactamente los mismos
// lotes, consumos, déficits y resultado fiscal que el motor anterior, que
// generó la instantánea `__snapshots__/motorEquivalencia.json` antes del cambio.
// Generación: con el motor de 37b664fe (antes de #737) y estos mismos mocks; el
// historial, la inserción y el volcado están en src/test/motorSintetico.ts.
//
// Tolerancia: los importes se comparan redondeados a 9 decimales. El motor
// anterior releía cada lote de la BD (NUMERIC(38,18), que redondea a 18
// decimales en cada escritura) y el actual opera en double hasta el volcado.
// Un double tiene unas 15-16 cifras significativas, así que con importes de
// cientos de euros la duodécima decimal ya es ruido: comprobado con las
// variantes de motorEquivalenciaVariantes.test.ts, a 12 decimales salen
// diferencias en la última cifra (un coste de 308,490514838752 frente a
// ...751). 9 decimales deja margen y es un nanoeuro, muy por debajo de
// cualquier céntimo que vea quien usa la app.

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

describe('motor FIFO: equivalencia con el motor anterior (#737)', () => {
  it('el historial sintético da los mismos lotes, consumos y resultado fiscal', async () => {
    const ops = historialSintetico();
    expect(ops.length).toBeGreaterThan(1000);
    await insertar(db, wallets, ops);
    const r = await runFifoEngine();
    const resumen = {
      lotsCreated: r.lotsCreated, lotsConsumed: r.lotsConsumed,
      totalGainEur: r.totalGainEur.toFixed(6), totalLossEur: r.totalLossEur.toFixed(6), totalNoComputableEur: r.totalNoComputableEur.toFixed(6),
      errors: r.errors.length, warnings: r.warnings.length, pendingWithdrawals: r.pendingWithdrawals,
      shortfalls: r.shortfalls.length, comisionesMayores: r.comisionesMayores.length, operacionesSinPrecio: r.operacionesSinPrecio.length,
    };
    await expect(JSON.stringify({ resumen, filas: await volcado(db) }, null, 1)).toMatchFileSnapshot('./__snapshots__/motorEquivalencia.json');
  }, 120_000);
});
