import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { readBackupData } from './backupTables';
import { restoreBackup } from './backupRestore';

// Restaurar una copia anterior a la migración 039 (#722) que repite un nombre
// de wallet con distinta caja: se renombra como en la migración, se avisa y
// las operaciones siguen en su wallet. Datos sintéticos.

let testDb: TestDatabase;
let pool: Pool;

async function restaurar(data: Awaited<ReturnType<typeof readBackupData>>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await restoreBackup(client, data, 38);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

describe('restaurar copias con nombres de wallet repetidos en distinta caja (#722)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('renombra la más nueva con « (2)», lo deja en la campana y conserva sus operaciones', async () => {
    const original = (await pool.query(`INSERT INTO wallets (name, type, created_at) VALUES ('AUD Ledger', 'hardware', '2024-01-01') RETURNING id`)).rows[0].id;
    const copia = await readBackupData(pool);
    // La copia trae una segunda wallet con el mismo nombre en minúsculas y una operación suya.
    const repetida = { ...copia.wallets.find(w => w.id === original)!, id: '00000000-0000-4000-8000-000000000722', name: 'aud ledger', created_at: '2024-02-01T00:00:00Z' };
    copia.wallets.push(repetida);
    copia.transactions.push({
      id: '00000000-0000-4000-8000-000000000723', operation_type: 'BUY', timestamp: '2024-05-01T10:00:00Z',
      asset: 'SINT', amount: 1, amount_net: 1, wallet_id: repetida.id,
    });

    await restaurar(copia);

    const nombres = (await pool.query(`SELECT id, name FROM wallets WHERE lower(name) LIKE 'aud ledger%' ORDER BY name`)).rows;
    expect(nombres).toEqual([{ id: original, name: 'AUD Ledger' }, { id: repetida.id, name: 'aud ledger (2)' }]);
    expect((await pool.query('SELECT wallet_id FROM transactions WHERE asset = $1', ['SINT'])).rows).toEqual([{ wallet_id: repetida.id }]);
    expect((await pool.query('SELECT wallet_id, nombre_anterior, nombre_nuevo FROM wallets_renombradas')).rows)
      .toEqual([{ wallet_id: repetida.id, nombre_anterior: 'aud ledger', nombre_nuevo: 'aud ledger (2)' }]);
  });

  it('una copia que deja la wallet con otro nombre retira su aviso; si lo conserva, el aviso sigue', async () => {
    const copia = await readBackupData(pool);
    expect(copia).not.toHaveProperty('wallets_renombradas');
    await restaurar(copia);
    expect((await pool.query('SELECT count(*)::int AS n FROM wallets_renombradas')).rows[0].n).toBe(1);

    const otra = { ...copia, wallets: copia.wallets.map(w => (w.name === 'aud ledger (2)' ? { ...w, name: 'Ledger de casa' } : w)) };
    await restaurar(otra);
    expect((await pool.query('SELECT count(*)::int AS n FROM wallets_renombradas')).rows[0].n).toBe(0);
  });
});
