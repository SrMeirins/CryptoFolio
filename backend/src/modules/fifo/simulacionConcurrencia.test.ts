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

  it('el recálculo no espera la fila de versión de una escritura abierta al guardar precios de rendimientos', async () => {
    const { bloquearMotor } = await import('./engine');
    const usuario: PoolClient = await pool.connect();
    const motor: PoolClient = await pool.connect();
    try {
      const id = (await pool.query(
        `INSERT INTO transactions (wallet_id, operation_type, timestamp, asset, amount, amount_net)
         VALUES ($1, 'STAKING_REWARD', '2025-03-01T10:00:00Z', 'SOL', 1, 1) RETURNING id`, [wallet])).rows[0].id;
      await usuario.query('BEGIN');
      await usuario.query(`UPDATE transactions SET notes = 'x' WHERE asset = 'ETH'`); // retiene la fila de versión
      await motor.query('BEGIN');
      await bloquearMotor(motor);
      await motor.query(`SET LOCAL lock_timeout = '500ms'`);
      // Como guardarPreciosRendimiento: sin tocar la versión, no espera a `usuario`.
      await motor.query(`SELECT set_config('cryptofolio.sin_version', 'on', true)`);
      await motor.query(`UPDATE transactions SET price_per_unit = 7 WHERE id = $1`, [id]);
      await motor.query('COMMIT');
      expect((await pool.query(`SELECT price_per_unit::float AS p FROM transactions WHERE id = $1`, [id])).rows[0].p).toBe(7);
      // Sin la variable, el mismo UPDATE sí espera esa fila (y vence el lock_timeout).
      await motor.query('BEGIN');
      await motor.query(`SET LOCAL lock_timeout = '300ms'`);
      await expect(motor.query(`UPDATE transactions SET price_per_unit = 8 WHERE id = $1`, [id])).rejects.toThrow(/lock timeout/);
    } finally {
      await motor.query('ROLLBACK').catch(() => undefined);
      await usuario.query('ROLLBACK').catch(() => undefined);
      motor.release();
      usuario.release();
    }
  });
});
