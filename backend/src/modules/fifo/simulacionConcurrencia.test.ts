import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Pool, PoolClient } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// #738 (migración 044): escribir en transactions toma la fila de versión hasta el
// COMMIT. Si la simulación de «Nueva operación» escribiera ANTES de pedir el
// bloqueo del motor, cruzaría con una escritura real que ya lo tiene y espera esa
// fila: interbloqueo y la escritura del usuario abortada. Ahora la simulación pide
// el bloqueo primero. Datos sintéticos.
vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

let testDb: TestDatabase;
let pool: Pool;
let wallet: string;

const esperarBloqueo = async (clausula: string) => {
  const hasta = Date.now() + 5000;
  while (Date.now() < hasta) {
    const r = await pool.query(`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND ${clausula}`);
    if (r.rowCount) return;
    await new Promise(res => setTimeout(res, 20));
  }
  throw new Error('la simulación no llegó a esperar el bloqueo');
};

describe('simulación y escrituras reales: orden de bloqueos (#738)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = (await import('../../db/client')).pool;
    wallet = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Concurrencia 738', 'exchange') RETURNING id`)).rows[0].id;
  });
  afterAll(async () => { if (testDb) await testDb.teardown(); });

  it('una escritura real con el bloqueo del motor termina y la simulación espera, sin interbloqueo', async () => {
    const { bloquearMotor } = await import('./engine');
    const { simularEfecto } = await import('./simulacion');
    const real: PoolClient = await pool.connect();
    try {
      // Escritura real, como conRecalculo: bloqueo del motor primero y después escribir.
      await real.query('BEGIN');
      await bloquearMotor(real);
      const simulada = simularEfecto(async c => (await c.query(
        `INSERT INTO transactions (wallet_id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount)
         VALUES ($1, 'BUY', '2025-01-01T10:00:00Z', 'BTC', 1, 1, 'EUR', 100) RETURNING id`, [wallet])).rows[0].id);
      const resultado = simulada.then(() => 'ok' as const, (e: unknown) => e);
      await esperarBloqueo(`wait_event = 'advisory'`);
      // La escritura real sigue: toma la fila de versión (con el orden antiguo, aquí se cruzaban).
      await real.query(
        `INSERT INTO transactions (wallet_id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount)
         VALUES ($1, 'BUY', '2025-01-02T10:00:00Z', 'ETH', 1, 1, 'EUR', 50)`, [wallet]);
      await real.query('COMMIT');
      const fin = await resultado;
      // La simulación se completa tras la escritura; nunca es la escritura real la abortada.
      expect(fin === 'ok' || !(fin instanceof Error && /deadlock/i.test(fin.message))).toBe(true);
      expect((await pool.query(`SELECT count(*)::int AS n FROM transactions WHERE asset = 'ETH'`)).rows[0].n).toBe(1);
      // Y la simulación no deja nada escrito.
      expect((await pool.query(`SELECT count(*)::int AS n FROM transactions WHERE asset = 'BTC'`)).rows[0].n).toBe(0);
    } finally {
      await real.query('ROLLBACK').catch(() => undefined);
      real.release();
    }
  });

  it('guardar los precios de rendimientos no espera la fila de versión y deja la marca desactivada', async () => {
    const { bloquearMotor } = await import('./engine');
    const { anotarPrecioRendimiento, guardarPreciosRendimiento } = await import('./precioRendimiento');
    const usuario: PoolClient = await pool.connect();
    const motor: PoolClient = await pool.connect();
    try {
      const fila = { id: '', operation_type: 'STAKING_REWARD', asset: 'SOL', timestamp: new Date('2025-03-01T10:00:00Z'), price_per_unit: null };
      fila.id = (await pool.query(
        `INSERT INTO transactions (wallet_id, operation_type, timestamp, asset, amount, amount_net)
         VALUES ($1, 'STAKING_REWARD', $2, 'SOL', 1, 1) RETURNING id`, [wallet, fila.timestamp])).rows[0].id;
      // Otra operación igual que el usuario no retiene (se crea antes de que retenga la versión).
      const otra = { ...fila, id: (await pool.query(
        `INSERT INTO transactions (wallet_id, operation_type, timestamp, asset, amount, amount_net)
         VALUES ($1, 'STAKING_REWARD', $2, 'SOL', 2, 2) RETURNING id`, [wallet, fila.timestamp])).rows[0].id };
      await usuario.query('BEGIN');
      await usuario.query(`UPDATE transactions SET notes = 'x' WHERE id = $1`, [fila.id]); // retiene la fila de versión y la operación
      await motor.query('BEGIN');
      await bloquearMotor(motor);
      await motor.query(`SET LOCAL lock_timeout = '500ms'`);
      const resultado = {} as Parameters<typeof guardarPreciosRendimiento>[0];
      anotarPrecioRendimiento(resultado, otra, 7);
      // Guardar el precio no espera a `usuario` (no marca la versión)...
      expect(await guardarPreciosRendimiento(resultado, motor)).toBe(1);
      // ...y la marca queda desactivada: una escritura posterior de la misma transacción sí marca
      // la versión, así que espera esa fila y vence el lock_timeout.
      expect((await motor.query(`SELECT current_setting('cryptofolio.sin_version', true) AS v`)).rows[0].v).toBe('off');
      await motor.query(`SET LOCAL lock_timeout = '300ms'`);
      await expect(motor.query(`UPDATE transactions SET notes = 'y' WHERE id = $1`, [otra.id])).rejects.toThrow(/lock timeout/);
    } finally {
      await motor.query('ROLLBACK').catch(() => undefined);
      await usuario.query('ROLLBACK').catch(() => undefined);
      motor.release();
      usuario.release();
    }
  });
});
