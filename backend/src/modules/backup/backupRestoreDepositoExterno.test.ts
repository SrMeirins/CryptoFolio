import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { readBackupData } from './backupTables';
import { restoreBackup } from './backupRestore';

// Restaurar una copia anterior a la migración 040 (#721) marca los depósitos de
// cripto externo importados como la propia migración, tenga la nota que tenga;
// una copia de la 040 en adelante se restaura tal cual. Datos sintéticos.

let testDb: TestDatabase;
let pool: Pool;

const marcas = async () => (await pool.query(
  `SELECT asset || '=' || deposito_externo AS f FROM transactions ORDER BY asset`,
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

describe('restaurar copias y depósitos de cripto externo (#721)', () => {
  let copia: Awaited<ReturnType<typeof readBackupData>>;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
    const wallet = (await pool.query(`SELECT id FROM wallets WHERE name = 'Bitvavo'`)).rows[0].id;
    const fila = (asset: string, manual: boolean, notas: string | null) => pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, manually_added, notes)
       VALUES ('DEPOSIT_CRYPTO', '2024-05-10T10:00:00Z', $1, 1, 1, $2, $3, $4)`,
      [asset, wallet, manual, notas]);
    await fila('AAA', false, 'nota editada');                // importado: se marca
    await fila('BBB', true, 'Depósito de cripto externo');   // manual con la frase: no
    // Una copia de antes de la 040 no trae la columna.
    copia = await readBackupData(pool);
    copia.transactions = copia.transactions.map(({ deposito_externo: _d, ...r }) => r);
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('una copia de schema 39 marca el depósito importado y no el manual', async () => {
    await restaurar(39, copia);
    expect(await marcas()).toEqual(['AAA=true', 'BBB=false']);
  });

  it('una copia de schema 40 no se toca', async () => {
    await restaurar(40, copia);
    expect(await marcas()).toEqual(['AAA=false', 'BBB=false']);
  });
});
