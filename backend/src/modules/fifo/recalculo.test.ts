import { describe, expect, it, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Estado del recálculo pendiente tras restaurar (#712), con datos sintéticos.
const { prefetchMock } = vi.hoisted(() => ({ prefetchMock: vi.fn(() => Promise.resolve()) }));
vi.mock('../prices/binance', () => ({
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: prefetchMock,
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

let testDb: TestDatabase;
let pool: Pool;
let mod: typeof import('./recalculo');
let marca: typeof import('./recalculoPendiente');

const marcar = () => marca.marcarRecalculoPendiente(pool);

describe('recálculo pendiente (#712)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    mod = await import('./recalculo');
    marca = await import('./recalculoPendiente');
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  beforeEach(async () => {
    prefetchMock.mockReset();
    prefetchMock.mockImplementation(() => Promise.resolve());
    await pool.query(`DELETE FROM app_config WHERE key = $1`, [marca.RECALCULO_PENDIENTE_KEY]);
  });

  it('sin marca el estado es ok, aunque haya un recálculo en marcha', async () => {
    expect(await mod.estadoRecalculo()).toEqual({ estado: 'ok' });
    const run = mod.recalcular();
    expect(await mod.estadoRecalculo()).toEqual({ estado: 'ok' });
    await run;
  });

  it('en curso mientras se recalcula y ok al terminar, con la marca borrada', async () => {
    let soltar!: () => void;
    prefetchMock.mockImplementation(() => new Promise<void>(r => { soltar = r; }));
    await marcar();
    await mod.cambiarYRecalcular('de prueba', async () => true);
    expect(await mod.estadoRecalculo()).toEqual({ estado: 'en-curso', fase: 'precios', done: 0, total: 0 });
    await vi.waitFor(() => expect(soltar).toBeDefined());
    soltar();
    await vi.waitFor(async () => expect(await mod.estadoRecalculo()).toEqual({ estado: 'ok' }));
  });

  it('un recálculo que falla queda registrado con contexto y en estado fallido', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    prefetchMock.mockImplementation(() => Promise.reject(new Error('fallo sintético')));
    await marcar();
    await mod.cambiarYRecalcular('tras restaurar una copia', async () => true);
    await vi.waitFor(async () => expect(await mod.estadoRecalculo()).toEqual({ estado: 'fallido' }));
    expect(log).toHaveBeenCalledWith('[ERROR] Recálculo FIFO tras restaurar una copia:', expect.objectContaining({ message: 'fallo sintético' }));
    log.mockRestore();
  });

  it('si el cambio no llega a aplicarse no se recalcula', async () => {
    await mod.cambiarYRecalcular('de prueba', async () => false);
    await expect(mod.cambiarYRecalcular('de prueba', async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(prefetchMock).not.toHaveBeenCalled();
  });
});
