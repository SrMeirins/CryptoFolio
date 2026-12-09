import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { readBackupData } from './backupTables';
import { restoreBackup } from './backupRestore';

// Restaurar una copia anterior a la migración 033 (#680) marca como pendientes las
// retiradas manuales sin destino, como la propia migración; una copia de la 033 en
// adelante se restaura tal cual. Datos sintéticos.

let testDb: TestDatabase;
let pool: Pool;

const pendientes = async () => (await pool.query(
  `SELECT asset || '=' || destination_pending AS f FROM transactions ORDER BY asset`,
)).rows.map((r: { f: string }) => r.f);

async function restaurar(schema: number, data: Awaited<ReturnType<typeof readBackupData>>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await restoreBackup(client, data, schema);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

describe('restaurar copias y retiradas manuales sin destino (#680)', () => {
  let copia: Awaited<ReturnType<typeof readBackupData>>;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
    const wallet = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
    const otra = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Destino copia', 'hardware') RETURNING id`)).rows[0].id;
    const fila = (asset: string, manual: boolean, destino: string | null) => pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, destination_wallet_id, manually_added, destination_pending)
       VALUES ('WITHDRAW', '2024-05-10T10:00:00Z', $1, 10, 10, $2, $3, $4, FALSE)`,
      [asset, wallet, destino, manual]);
    await fila('ADA', true, null);   // manual sin destino
    await fila('BTC', true, otra);   // manual con destino
    await fila('DOT', false, null);  // importada sin destino
    copia = await readBackupData(pool);
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('una copia de schema 32 deja pendiente la retirada manual sin destino', async () => {
    await restaurar(32, copia);
    expect(await pendientes()).toEqual(['ADA=true', 'BTC=false', 'DOT=false']);
  });

  it('una copia de schema 33 no se toca', async () => {
    await restaurar(33, copia);
    expect(await pendientes()).toEqual(['ADA=false', 'BTC=false', 'DOT=false']);
  });
});
