import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Simulación del efecto de una operación (#551): como mucho una en marcha y otra
// esperando (la que esperaba se descarta al llegar otra más reciente), y un tope
// total que corta la transacción aunque cada sentencia sea corta.

let testDb: TestDatabase;

describe('simularEfecto: turno único y tope total (#551)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
  });

  afterAll(async () => {
    delete process.env.SIMULACION_TOPE_MS;
    if (testDb) await testDb.teardown();
  });

  it('corta una simulación que supera el tope total y la deshace', async () => {
    process.env.SIMULACION_TOPE_MS = '300';
    const { simularEfecto } = await import('./simulacion');
    const inicio = Date.now();
    await expect(simularEfecto(async client => {
      // Varias sentencias cortas que en total superan el tope.
      for (let i = 0; i < 20; i++) await client.query('SELECT pg_sleep(0.1)');
      return '00000000-0000-4000-8000-000000000000';
    })).rejects.toThrow();
    expect(Date.now() - inicio).toBeLessThan(1500);
    delete process.env.SIMULACION_TOPE_MS;
  });

  it('descarta la simulación que esperaba turno cuando llega otra más reciente', async () => {
    const { simularEfecto, SimulacionSustituida } = await import('./simulacion');
    // Cada aserción se engancha al crear su promesa: la intermedia se rechaza en cuanto llega la
    // última, y sin manejador ya puesto vitest lo cuenta como rechazo no capturado.
    const lenta = expect(simularEfecto(async client => { await client.query('SELECT pg_sleep(0.3)'); throw new Error('fin lenta'); }))
      .rejects.toThrow('fin lenta');
    const intermedia = expect(simularEfecto(async () => { throw new Error('no debería ejecutarse'); }))
      .rejects.toBeInstanceOf(SimulacionSustituida);
    const ultima = expect(simularEfecto(async () => { throw new Error('fin ultima'); })).rejects.toThrow('fin ultima');
    await Promise.all([lenta, intermedia, ultima]);
  });
});
