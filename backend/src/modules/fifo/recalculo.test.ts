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
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[ERROR\] Recálculo FIFO tras restaurar una copia: name=Error code=-\n\s+at /));
    log.mockRestore();
  });

  it('el registro no vuelca el objeto ni el mensaje del error de la base de datos', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    prefetchMock.mockImplementation(() => Promise.reject(Object.assign(new Error('valor "AAA 123"'), { code: '23514', detail: 'Failing row contains (AAA, 123)' })));
    await marcar();
    await mod.cambiarYRecalcular('de prueba', async () => true);
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
    expect(log.mock.calls[0]).toHaveLength(1);
    expect(log.mock.calls[0][0]).toContain('code=23514');
    expect(log.mock.calls[0][0]).not.toMatch(/AAA|123\)|Failing row/);
    log.mockRestore();
  });

  it('de las operaciones con error solo registra cuántas y sus ids', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = '00000000-0000-4000-8000-000000000001';
    const engine = await import('./engine');
    const run = vi.spyOn(engine, 'runFifoEngine').mockResolvedValueOnce(
      { errors: [`Error en tx ${id} (SELL AAA @ 2024-01-01T00:00:00.000Z): faltan 5 AAA en la wallet Sintética`] } as never);
    await mod.cambiarYRecalcular('de prueba', async () => true);
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith(`[ERROR] Recálculo FIFO de prueba: 1 operaciones con error, ids: ${id}`));
    run.mockRestore();
    log.mockRestore();
  });

  it('si el cambio no llega a aplicarse no se recalcula', async () => {
    await mod.cambiarYRecalcular('de prueba', async () => false);
    await expect(mod.cambiarYRecalcular('de prueba', async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(prefetchMock).not.toHaveBeenCalled();
  });

  describe('al arrancar (#713)', () => {
    it('con la marca puesta programa un recálculo y queda «ok»', async () => {
      await marcar();
      await mod.reanudarRecalculoPendiente();
      expect(await mod.estadoRecalculo()).toMatchObject({ estado: 'en-curso' });
      await mod.recalculosTerminados();
      expect(await mod.estadoRecalculo()).toEqual({ estado: 'ok' });
    });

    it('sin marca no recalcula', async () => {
      await mod.reanudarRecalculoPendiente();
      await mod.recalculosTerminados();
      expect(prefetchMock).not.toHaveBeenCalled();
    });
  });

  describe('recálculo agrupado de las escrituras (#713)', () => {
    it('con la marca puesta y el recálculo programado, el estado es «en curso», no «fallido»', async () => {
      await marcar();
      const hecha = mod.programarRecalculo('de prueba');
      expect(await mod.estadoRecalculo()).toEqual({ estado: 'en-curso', fase: 'precios', done: 0, total: 0 });
      await hecha;
      expect(await mod.estadoRecalculo()).toEqual({ estado: 'ok' });
    });

    it('las escrituras que llegan durante un recálculo se agrupan en uno solo posterior', async () => {
      const engine = await import('./engine');
      const run = vi.spyOn(engine, 'runFifoEngine');
      let soltar!: () => void;
      prefetchMock.mockImplementationOnce(() => new Promise<void>(r => { soltar = r; }));
      try {
        const primera = mod.programarRecalculo('a');
        await vi.waitFor(() => expect(soltar).toBeDefined());
        // Tres escrituras mientras corre la primera: comparten la misma tanda.
        const [b, c, d] = [mod.programarRecalculo('b'), mod.programarRecalculo('c'), mod.programarRecalculo('d')];
        expect(b).toBe(c);
        expect(c).toBe(d);
        expect(b).not.toBe(primera);
        soltar();
        await Promise.all([primera, b]);
        await mod.recalculosTerminados();
        expect(run).toHaveBeenCalledTimes(2);
      } finally {
        run.mockRestore();
      }
    });

    it('un recálculo programado que falla no rechaza la promesa: queda en el registro y en «fallido»', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      prefetchMock.mockImplementationOnce(() => Promise.reject(new Error('fallo sintético')));
      await marcar();
      await expect(mod.programarRecalculo('tras guardar')).resolves.toBeUndefined();
      expect(await mod.estadoRecalculo()).toEqual({ estado: 'fallido' });
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[ERROR\] Recálculo FIFO tras guardar: name=Error/));
      log.mockRestore();
    });
  });
});
