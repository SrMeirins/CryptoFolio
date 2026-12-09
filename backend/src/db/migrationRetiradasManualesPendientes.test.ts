import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 033 (#680): las retiradas manuales sin destino guardadas antes del
// arreglo pasan a estar pendientes de destino. Datos sintéticos.
const up = readFileSync(path.join(__dirname, 'migrations/033_retiradas_manuales_pendientes.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/033_retiradas_manuales_pendientes.sql'), 'utf8');

let testDb: TestDatabase;
let pool: Pool;

const flags = async () => (await pool.query(
  `SELECT asset || '=' || destination_pending AS f FROM transactions ORDER BY asset`,
)).rows.map((r: { f: string }) => r.f);

describe('migración 033_retiradas_manuales_pendientes', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
    const wallet = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
    const otra = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Destino 033', 'hardware') RETURNING id`)).rows[0].id;
    const fila = (asset: string, op: string, manual: boolean, destino: string | null) => pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, destination_wallet_id, manually_added, destination_pending)
       VALUES ($1::operation_type, '2024-05-10T10:00:00Z', $2, 10, 10, $3, $4, $5, FALSE)`,
      [op, asset, wallet, destino, manual]);
    await fila('ADA', 'WITHDRAW', true, null);   // manual sin destino: se marca
    await fila('BTC', 'WITHDRAW', true, otra);   // manual con destino: no
    await fila('DOT', 'WITHDRAW', false, null);  // importada: no
    await fila('XRP', 'LOST', true, null);       // otro tipo: no
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('marca solo las retiradas manuales sin destino y es idempotente', async () => {
    await pool.query(up);
    await pool.query(up);
    expect(await flags()).toEqual(['ADA=true', 'BTC=false', 'DOT=false', 'XRP=false']);
  });

  it('la reversión las devuelve a no pendientes sin tocar el resto', async () => {
    await pool.query(down);
    expect(await flags()).toEqual(['ADA=false', 'BTC=false', 'DOT=false', 'XRP=false']);
  });
});
