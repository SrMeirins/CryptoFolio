import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 038 (#709): efecto fiscal de cada déficit y marca del lote sin
// coste. Se parte de la reversión para clasificar déficits ya guardados. Datos
// sintéticos.
const up = readFileSync(path.join(__dirname, 'migrations/038_deficit_fiscal.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/038_deficit_fiscal.sql'), 'utf8');

let testDb: TestDatabase;
let pool: Pool;
let walletId: string;

async function deficit(op: string, amount: number, requested: number, fee?: { asset: string; amount: number }, asset = 'SINT'): Promise<string> {
  const id = (await pool.query(
    `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, fee_asset, fee_amount, wallet_id)
     VALUES ($1::operation_type, '2024-05-01T10:00:00Z', 'SINT', $2, $2, $3, $4, $5) RETURNING id`,
    [op, amount, fee?.asset ?? null, fee?.amount ?? null, walletId])).rows[0].id;
  return (await pool.query(
    `INSERT INTO fifo_shortfalls (transaction_id, asset, wallet_id, requested, missing) VALUES ($1, $2, $3, $4, $4) RETURNING id`,
    [id, asset, walletId, requested])).rows[0].id;
}
const efecto = async (id: string) => (await pool.query('SELECT efecto_fiscal FROM fifo_shortfalls WHERE id = $1', [id])).rows[0].efecto_fiscal;
const pendiente = async () => (await pool.query(`SELECT 1 FROM app_config WHERE key = 'fifo_recalculo_pendiente'`)).rows.length === 1;
const columnas = async () => (await pool.query(
  `SELECT table_name FROM information_schema.columns
   WHERE (table_name, column_name) IN (('fifo_shortfalls', 'efecto_fiscal'), ('fifo_lots', 'por_deficit')) ORDER BY 1`)).rows.length;

describe('migración 038_deficit_fiscal', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Migración 038', 'hardware') RETURNING id`)).rows[0].id;
  }, 30000);
  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('clasifica los déficits ya guardados sin esperar a un recálculo, y es idempotente', async () => {
    await pool.query(down);
    expect(await columnas()).toBe(0);
    // Sin déficits no hay nada que reclasificar.
    await pool.query(up);
    expect(await pendiente()).toBe(false);
    await pool.query(down);
    const venta = await deficit('SELL', 3, 3);
    const donacion = await deficit('GIFT_SENT', 3, 3);
    const perdida = await deficit('LOST', 3, 3);
    const traspaso = await deficit('WITHDRAW', 5, 5, { asset: 'SINT', amount: 0.1 });
    const comision = await deficit('WITHDRAW', 5, 0.1, { asset: 'SINT', amount: 0.1 });
    const otroActivo = await deficit('TRANSFER_INTERNAL', 5, 0.2, { asset: 'BNB', amount: 0.2 }, 'BNB');
    await pool.query(up);
    for (const id of [venta, donacion, comision, otroActivo]) expect(await efecto(id)).toBe('sin_computar');
    for (const id of [perdida, traspaso]) expect(await efecto(id)).toBe('ninguno');
    // La clasificación es aproximada: el recálculo queda pendiente, y solo la primera vez.
    expect(await pendiente()).toBe(true);
    await pool.query(`DELETE FROM app_config WHERE key = 'fifo_recalculo_pendiente'`);
    // Repetirla no pisa lo que haya escrito el motor.
    await pool.query(`UPDATE fifo_shortfalls SET efecto_fiscal = 'coste_cero' WHERE id = $1`, [venta]);
    await pool.query(up);
    expect(await efecto(venta)).toBe('coste_cero');
    expect(await pendiente()).toBe(false);
    await expect(pool.query(`UPDATE fifo_shortfalls SET efecto_fiscal = 'otro' WHERE id = $1`, [venta])).rejects.toThrow();
  });

  it('la reversión quita las columnas y las ganancias con coste 0; volver a aplicarla las recrea', async () => {
    const tx = (await pool.query(`SELECT transaction_id AS id FROM fifo_shortfalls WHERE efecto_fiscal = 'coste_cero'`)).rows[0].id;
    const lote = (await pool.query(
      `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, open_transaction_id, opened_at, is_closed, wallet_id, por_deficit)
       VALUES ('SINT', 3, 0, 0, 0, $1, NOW(), TRUE, $2, TRUE) RETURNING id`, [tx, walletId])).rows[0].id;
    await pool.query(
      `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
       VALUES ($1, $2, 3, 0, 300, 300, 'GAIN', NOW())`, [lote, tx]);
    await pool.query(down);
    expect(await columnas()).toBe(0);
    expect((await pool.query('SELECT (SELECT count(*) FROM fifo_lots)::int AS l, (SELECT count(*) FROM fifo_lot_consumptions)::int AS c')).rows[0]).toEqual({ l: 0, c: 0 });
    await pool.query(up);
    expect(await columnas()).toBe(2);
  });
});
