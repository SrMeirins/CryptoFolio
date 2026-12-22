import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Migración 039 (#722): nombres de wallet únicos sin distinguir mayúsculas.
// Se parte de la reversión para crear duplicados como los de una base
// anterior. Datos sintéticos.
const up = readFileSync(path.join(__dirname, 'migrations/039_wallets_nombre_sin_caja.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/039_wallets_nombre_sin_caja.sql'), 'utf8');

let testDb: TestDatabase;
let pool: Pool;

const wallet = async (name: string, creada: string) =>
  (await pool.query(`INSERT INTO wallets (name, type, created_at) VALUES ($1, 'hardware', $2) RETURNING id`, [name, creada])).rows[0].id as string;
const nombre = async (id: string) => (await pool.query('SELECT name FROM wallets WHERE id = $1', [id])).rows[0].name as string;
const renombradas = async () => (await pool.query(
  `SELECT r.nombre_anterior || ' = ' || w.name AS f FROM wallets_renombradas r JOIN wallets w ON w.id = r.wallet_id`,
)).rows.map((r: { f: string }) => r.f).sort();

describe('migración 039_wallets_nombre_sin_caja', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
  }, 30000);
  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('renombra dos y tres duplicados con « (2)» y « (3)», conserva la más antigua y sus operaciones', async () => {
    await pool.query(down);
    const a1 = await wallet('AUD Ledger', '2024-01-01T00:00:00Z');
    const a2 = await wallet('aud ledger', '2024-02-01T00:00:00Z');
    const b1 = await wallet('Fria', '2024-01-01T00:00:00Z');
    const b2 = await wallet('FRIA', '2024-03-01T00:00:00Z');
    const b3 = await wallet('fria', '2024-02-01T00:00:00Z');
    // Ya existe un nombre con « (2)»: el renombrado salta al siguiente libre.
    const libre = await wallet('Fria (2)', '2024-04-01T00:00:00Z');
    // Del sistema: se conserva aunque sea más nueva.
    const propia = await wallet('bitvavo', '2020-01-01T00:00:00Z');
    const tx = (await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, destination_wallet_id)
       VALUES ('TRANSFER_INTERNAL', '2024-05-01T10:00:00Z', 'SINT', 1, 1, $1, $2) RETURNING id`, [a2, b3])).rows[0].id;

    await pool.query(up);

    expect(await nombre(a1)).toBe('AUD Ledger');
    expect(await nombre(a2)).toBe('aud ledger (2)');
    expect(await nombre(b1)).toBe('Fria');
    expect(await nombre(b3)).toBe('fria (3)');
    expect(await nombre(b2)).toBe('FRIA (4)');
    expect(await nombre(libre)).toBe('Fria (2)');
    expect(await nombre(propia)).toBe('bitvavo (2)');
    expect((await pool.query(`SELECT name FROM wallets WHERE name = 'Bitvavo' AND is_system`)).rows).toHaveLength(1);
    expect(await renombradas()).toEqual(['aud ledger = aud ledger (2)', 'bitvavo = bitvavo (2)', 'fria = fria (3)', 'FRIA = FRIA (4)'].sort());
    // Ninguna operación pierde su wallet.
    expect((await pool.query('SELECT wallet_id, destination_wallet_id FROM transactions WHERE id = $1', [tx])).rows[0])
      .toEqual({ wallet_id: a2, destination_wallet_id: b3 });

    // Espacios en los extremos: cuentan como el mismo nombre; al resto se les quitan.
    await pool.query(down);
    const espacio = await wallet('AUD Ledger ', '2024-07-01T00:00:00Z');
    const conEspacios = await wallet('  Solo una  ', '2024-07-01T00:00:00Z');
    // 100 caracteres: la base se recorta para que quepa el sufijo.
    const largo = 'L'.repeat(100);
    const l1 = await wallet(largo, '2024-01-01T00:00:00Z');
    const l2 = await wallet(largo.toLowerCase(), '2024-02-01T00:00:00Z');
    const casi = 'M'.repeat(99);
    await wallet(casi, '2024-01-01T00:00:00Z');
    const c2 = await wallet(casi.toLowerCase() + ' ', '2024-02-01T00:00:00Z');
    await pool.query(up);
    expect(await nombre(espacio)).toBe('AUD Ledger (3)');
    expect(await nombre(conEspacios)).toBe('Solo una');
    expect(await nombre(l1)).toBe(largo);
    expect(await nombre(l2)).toBe('l'.repeat(96) + ' (2)');
    expect(await nombre(c2)).toBe('m'.repeat(96) + ' (2)');
    expect((await pool.query('SELECT max(char_length(name))::int AS m FROM wallets')).rows[0].m).toBe(100);
    expect((await pool.query(`SELECT count(*)::int AS n FROM wallets_renombradas WHERE nombre_nuevo = (SELECT name FROM wallets WHERE id = wallet_id)`)).rows[0].n).toBe(7);

    // Idempotente.
    await pool.query(up);
    expect(await renombradas()).toHaveLength(7);
    // Desde aquí la BD rechaza un nombre que solo cambia en la caja.
    await expect(wallet('AUD LEDGER', '2024-06-01T00:00:00Z')).rejects.toMatchObject({ code: '23505', constraint: 'wallets_nombre_sin_caja' });
    await expect(wallet(' aud ledger', '2024-06-01T00:00:00Z')).rejects.toMatchObject({ code: '23505', constraint: 'wallets_nombre_sin_caja' });
  });

  it('la reversión quita el índice y la tabla y devuelve los nombres anteriores', async () => {
    await pool.query(down);
    expect((await pool.query(`SELECT to_regclass('wallets_renombradas') AS t, to_regclass('wallets_nombre_sin_caja') AS i`)).rows[0])
      .toEqual({ t: null, i: null });
    expect((await pool.query(`SELECT count(*)::int AS n FROM wallets WHERE lower(btrim(name)) = 'aud ledger'`)).rows[0].n).toBe(3);
    await pool.query(up);
    expect(await renombradas()).toHaveLength(7);
  });
});
