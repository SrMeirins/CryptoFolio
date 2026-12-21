import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migraciones 036 y 037 (#708): pérdidas no computables. La base de test se crea
// desde schema.sql, que ya las incluye: se revierte primero para partir de una
// base anterior con consumos LOSS de donaciones y pérdidas. Datos sintéticos.
const leer = (f: string) => readFileSync(path.join(__dirname, f), 'utf8');
const up036 = leer('migrations/036_perdidas_no_computables.sql');
const up037 = leer('migrations/037_reclasificar_perdidas_no_computables.sql');
const down036 = leer('migrations/down/036_perdidas_no_computables.sql');
const down037 = leer('migrations/down/037_reclasificar_perdidas_no_computables.sql');

let testDb: TestDatabase;
let pool: Pool;

const tipos = async () => (await pool.query(
  `SELECT t.operation_type::text || ':' || l.asset || ':' || c.fiscal_event_type::text || ':' || c.gain_loss_eur::float AS f
   FROM fifo_lot_consumptions c JOIN transactions t ON t.id = c.consuming_transaction_id JOIN fifo_lots l ON l.id = c.lot_id
   ORDER BY 1`)).rows.map((r: { f: string }) => r.f);

const vista = async () => (await pool.query(`SELECT total_gain_loss_eur::float AS neto FROM v_fiscal_year`)).rows[0]?.neto;

describe('migraciones 036 y 037: pérdidas no computables', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
    await pool.query(down036);
    const wallet = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Migración 036', 'hardware') RETURNING id`)).rows[0].id;
    const tx = async (op: string, asset: string) => (await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, notes)
       VALUES ($1::operation_type, '2025-05-10T10:00:00Z', $2, 1, 1, $3, 'Robo denunciado') RETURNING id`, [op, asset, wallet])).rows[0].id;
    const compra = await tx('BUY', 'SINT');
    const lote = async (asset: string) => (await pool.query(
      `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, open_transaction_id, opened_at, wallet_id)
       VALUES ($1, 10, 0, 1000, 100, $2, '2025-01-01T00:00:00Z', $3) RETURNING id`, [asset, compra, wallet])).rows[0].id;
    const loteSint = await lote('SINT');
    const loteBnb = await lote('BNB');
    const consumo = (txId: string, loteId: string, tipo: string, gl: number) => pool.query(
      `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
       VALUES ($1, $2, 1, 100, $3, $4, $5::fiscal_event_type, '2025-05-10T10:00:00Z')`, [loteId, txId, 100 + gl, gl, tipo]);
    const donacion = await tx('GIFT_SENT', 'SINT');
    await consumo(donacion, loteSint, 'LOSS', -40);
    await consumo(donacion, loteBnb, 'LOSS', -1); // comisión en otro activo: computa
    await consumo(await tx('GIFT_SENT', 'SINT'), loteSint, 'GAIN', 30);
    await consumo(await tx('LOST', 'SINT'), loteSint, 'LOSS', -100);
    await consumo(await tx('SELL', 'SINT'), loteSint, 'LOSS', -20);
    // Resultado 0 (lote de coste 0): el motor lo guardaba como GAIN.
    await consumo(await tx('LOST', 'SINT'), loteSint, 'GAIN', 0);
    await consumo(await tx('GIFT_SENT', 'SINT'), loteSint, 'GAIN', 0);
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('reclasifica las pérdidas de donaciones y de LOST sin tocar importes ni lo demás, y es idempotente', async () => {
    expect(await vista()).toBe(-131);
    for (let i = 0; i < 2; i++) {
      await pool.query(up036);
      await pool.query(up037);
    }
    expect(await tipos()).toEqual([
      'GIFT_SENT:BNB:LOSS:-1',
      'GIFT_SENT:SINT:GAIN:0',
      'GIFT_SENT:SINT:GAIN:30',
      'GIFT_SENT:SINT:NO_COMPUTABLE:-40',
      'LOST:SINT:NO_COMPUTABLE:-100',
      'LOST:SINT:NO_COMPUTABLE:0',
      'SELL:SINT:LOSS:-20',
    ]);
    // La nota no justifica la pérdida: «pérdida justificada» nace en false.
    expect((await pool.query(`SELECT bool_or(perdida_justificada) AS j FROM transactions`)).rows[0].j).toBe(false);
    expect(await vista()).toBe(9);
  });

  it('una pérdida justificada sigue computando', async () => {
    await pool.query(down037);
    await pool.query(`UPDATE transactions SET perdida_justificada = TRUE WHERE operation_type = 'LOST'`);
    await pool.query(up037);
    expect(await tipos()).toContain('LOST:SINT:LOSS:-100');
    expect(await tipos()).toContain('LOST:SINT:GAIN:0');
  });

  it('la reversión deja todo como antes y volver a aplicarla lo restaura', async () => {
    await pool.query(down037);
    await pool.query(down036);
    expect((await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'transactions' AND column_name = 'perdida_justificada'`)).rowCount).toBe(0);
    expect((await pool.query(`SELECT enum_range(NULL::fiscal_event_type)::text AS r`)).rows[0].r).toBe('{GAIN,LOSS,NONE}');
    expect(await vista()).toBe(-131);
    await pool.query(up036);
    await pool.query(up037);
    expect(await vista()).toBe(9);
  });
});
