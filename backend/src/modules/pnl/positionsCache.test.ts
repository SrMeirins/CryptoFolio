import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Caché de eventos de posición del P&L (#739), validada con las versiones de
// transacciones (044) y lotes (045). Datos sintéticos.
let testDb: TestDatabase;
let pool: Pool;
let positions: typeof import('./positions');
let wallet = '';

const versiones = async () => Object.fromEntries((await pool.query(`SELECT nombre, version FROM versiones_datos`)).rows.map((r: { nombre: string; version: string }) => [r.nombre, r.version]));

async function compraConLote(asset: string, qty: number): Promise<{ tx: string; lote: string }> {
  const tx = (await pool.query(
    `INSERT INTO transactions (wallet_id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount)
     VALUES ($1, 'BUY', NOW() - interval '2 days', $2, $3, $3, 'EUR', 100) RETURNING id`, [wallet, asset, qty])).rows[0].id;
  const lote = (await pool.query(
    `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, fee_eur, open_transaction_id, opened_at, wallet_id)
     VALUES ($1, $2, $2, 100, 50, 0, $3, NOW() - interval '2 days', $4) RETURNING id`, [asset, qty, tx, wallet])).rows[0].id;
  return { tx, lote };
}
const cantidad = async (asset: string) => (await positions.loadPositionEvents()).filter(e => e.asset === asset).reduce((s, e) => s + e.delta, 0);

describe('caché de eventos de posición (#739)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = (await import('../../db/client')).pool;
    positions = await import('./positions');
    wallet = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Prueba 739', 'exchange') RETURNING id`)).rows[0].id;
  });
  afterAll(async () => { if (testDb) await testDb.teardown(); });
  beforeEach(() => positions.vaciarCacheEventos());

  it('sin cambios devuelve el mismo resultado sin releer los datos', async () => {
    await compraConLote('BTC', 2);
    const a = await positions.loadPositionEvents();
    const b = await positions.loadPositionEvents();
    expect(b).toBe(a);
  });

  it('una operación nueva, y los lotes que escribe el motor después, invalidan la caché', async () => {
    const antes = await cantidad('BTC');
    const { tx, lote } = await compraConLote('BTC', 3);
    expect(await cantidad('BTC')).toBe(antes + 3);
    // El motor reescribe los lotes tras confirmar la operación: una lectura intermedia no deja datos viejos.
    await pool.query(`UPDATE fifo_lots SET quantity_original = 5 WHERE id = $1`, [lote]);
    expect(await cantidad('BTC')).toBe(antes + 5);
    await pool.query(`DELETE FROM fifo_lots WHERE id = $1`, [lote]);
    expect(await cantidad('BTC')).toBe(antes);
    await pool.query(`DELETE FROM transactions WHERE id = $1`, [tx]);
  });

  it('un consumo de lote invalida la caché', async () => {
    const { tx, lote } = await compraConLote('ETH', 4);
    const antes = await cantidad('ETH');
    await pool.query(
      `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
       VALUES ($1, $2, 1, 0, 10, 10, 'GAIN', NOW())`, [lote, tx]);
    expect(await cantidad('ETH')).toBe(antes - 1);
  });

  it('un fallo al cargar no se queda en la caché', async () => {
    const { db } = await import('../../db/client');
    const q = db.query.bind(db);
    let fallos = 1;
    (db as { query: unknown }).query = (...a: unknown[]) => {
      if (fallos > 0 && String(a[0]).includes('FROM fifo_lots')) { fallos--; return Promise.reject(new Error('caída sintética')); }
      return (q as (...x: unknown[]) => unknown)(...a);
    };
    try {
      await expect(positions.loadPositionEvents()).rejects.toThrow('caída sintética');
      expect(Array.isArray(await positions.loadPositionEvents())).toBe(true);
    } finally { (db as { query: unknown }).query = q; }
  });

  it('la migración 045 deja la fila de lotes y se mueve con TRUNCATE', async () => {
    const v0 = (await versiones()).lotes;
    expect(v0).toMatch(/^[0-9a-f-]{36}$/);
    await pool.query(`TRUNCATE fifo_lot_consumptions`);
    expect((await versiones()).lotes).not.toBe(v0);
  });
});
