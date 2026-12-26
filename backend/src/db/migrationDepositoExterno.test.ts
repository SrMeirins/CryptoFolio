import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 040 (#721): los depósitos de cripto externo se reconocen por una
// marca propia y no por el texto de la nota. Se parte de la reversión para
// tener la base de antes. Datos sintéticos.
const up = readFileSync(path.join(__dirname, 'migrations/040_deposito_externo.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/040_deposito_externo.sql'), 'utf8');

const NOTA = 'Depósito de cripto externo — coste de adquisición original desconocido. Verificar y ajustar si es necesario.';

let testDb: TestDatabase;
let pool: Pool;

const marcas = async () => (await pool.query(
  `SELECT asset || '=' || deposito_externo AS f FROM transactions ORDER BY asset`,
)).rows.map((r: { f: string }) => r.f);

describe('migración 040_deposito_externo', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
  }, 30000);
  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('marca los depósitos importados con la nota original, editada o ausente, y no las manuales', async () => {
    await pool.query(down);
    const wallet = (await pool.query(`SELECT id FROM wallets WHERE name = 'Bitvavo'`)).rows[0].id;
    const fila = (asset: string, op: string, manual: boolean, notas: string | null, original: object | null = null) => pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, manually_added, notes, original_import)
       VALUES ($1::operation_type, '2024-05-10T10:00:00Z', $2, 1, 1, $3, $4, $5, $6)`,
      [op, asset, wallet, manual, notas, original === null ? null : JSON.stringify(original)]);
    await fila('AAA', 'DEPOSIT_CRYPTO', false, NOTA);             // nota original: sí
    await fila('BBB', 'DEPOSIT_CRYPTO', false, 'mi ledger');       // nota editada: sí
    await fila('CCC', 'DEPOSIT_CRYPTO', false, null);              // nota borrada: sí
    await fila('DDD', 'DEPOSIT_CRYPTO', true, NOTA);               // manual con la frase: no
    await fila('EEE', 'BUY', false, `Compra. ${NOTA}`);            // otro tipo con la frase: no
    // Importada como depósito y cambiada de tipo después: se marca, como se importó.
    await fila('FFF', 'BUY', false, null, { operation_type: 'DEPOSIT_CRYPTO' });
    // Importada como depósito fiat y cambiada a cripto: no era un depósito externo.
    await fila('GGG', 'DEPOSIT_CRYPTO', false, null, { operation_type: 'DEPOSIT_FIAT' });

    await pool.query(up);
    expect(await marcas()).toEqual(['AAA=true', 'BBB=true', 'CCC=true', 'DDD=false', 'EEE=false', 'FFF=true', 'GGG=false']);

    // Idempotente.
    await pool.query(up);
    expect(await marcas()).toEqual(['AAA=true', 'BBB=true', 'CCC=true', 'DDD=false', 'EEE=false', 'FFF=true', 'GGG=false']);
  });

  it('la reversión quita la columna y su índice sin tocar las operaciones', async () => {
    const antes = (await pool.query('SELECT count(*)::int AS n FROM transactions')).rows[0].n;
    await pool.query(down);
    const col = await pool.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'transactions' AND column_name = 'deposito_externo'`);
    expect(col.rows).toHaveLength(0);
    const idx = await pool.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'idx_transactions_deposito_externo'`);
    expect(idx.rows).toHaveLength(0);
    expect((await pool.query('SELECT count(*)::int AS n FROM transactions')).rows[0].n).toBe(antes);
    await pool.query(up);
  });
});
