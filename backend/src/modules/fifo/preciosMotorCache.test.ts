import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { extras, historialSintetico, insertar, precargarCache } from '../../test/motorSintetico';

// El motor (#737) lee de una vez la caché de la BD (leerCacheBd) y solo pide al
// proveedor los precios del día que no están en price_cache. El precio del
// momento se simula con un valor fijo: el real recurre al del día cuando no
// hay velas, y eso pediría también los días cacheados por otra vía.

const { precioDia } = vi.hoisted(() => ({
  precioDia: vi.fn(async (asset: string, _fecha: Date): Promise<number | null> => (asset === 'EUR' ? 1 : 10)),
}));
vi.mock('../prices/binance', () => ({ getHistoricalPriceEur: precioDia }));
vi.mock('../prices/momento', async orig => ({
  ...await orig<typeof import('../prices/momento')>(),
  getPrecioMomentoEur: vi.fn(async () => ({ precio: 10, fuente: '1h' as const })),
}));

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

describe('precios del motor: caché de la BD (#737)', () => {
  it('los precios que ya están en price_cache no se piden al proveedor', async () => {
    const ops = [...historialSintetico(), ...extras()];
    await insertar(db, wallets, ops);
    await precargarCache(db, ops);
    const enCache = new Set((await db.query(`SELECT asset || '|' || price_date AS k FROM price_cache`)).rows.map(r => r.k as string));
    expect(enCache.size).toBeGreaterThan(0);
    precioDia.mockClear();
    await runFifoEngine();
    const pedidos = precioDia.mock.calls.map(([a, f]) => `${a}|${f.toISOString().slice(0, 10)}`);
    expect(pedidos.length).toBeGreaterThan(0);
    expect(pedidos.filter(k => enCache.has(k))).toEqual([]);
  }, 120_000);
});
