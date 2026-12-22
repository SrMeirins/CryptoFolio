import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Nombres de wallet sin distinguir mayúsculas (#722): alta, edición, alta desde
// la revisión de una importación y aviso de las renombradas. Datos sintéticos.
let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;

const MENSAJE = 'Ya existe la wallet «AUD Ledger»: elige otro nombre (no se distinguen mayúsculas y minúsculas)';

describe('routes/wallets — nombres sin distinguir mayúsculas (#722)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    app = (await import('../app')).default;
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  const crear = (name: string) => request(app).post('/api/wallets').send({ name, type: 'hardware' });
  const cuantas = async (name: string) =>
    (await pool.query('SELECT count(*)::int AS n FROM wallets WHERE lower(name) = lower($1)', [name])).rows[0].n as number;

  it('crear una wallet que solo difiere en la caja de otra devuelve 409 y no la crea', async () => {
    expect((await crear('AUD Ledger')).status).toBe(201);
    for (const name of ['aud ledger', 'AUD LEDGER', 'AUD Ledger', ' AUD Ledger  ']) {
      const res = await crear(name);
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: MENSAJE });
    }
    expect(await cuantas('aud ledger')).toBe(1);
  });

  it('guarda el nombre sin los espacios de los extremos, en el alta y en la edición', async () => {
    const res = await crear('  Con espacios  ')
    expect(res.status).toBe(201);
    expect(res.body.name).toBe('Con espacios');
    expect((await request(app).put(`/api/wallets/${res.body.id}`).send({ name: ' Con espacios bis ' })).status).toBe(200);
    expect((await pool.query('SELECT name FROM wallets WHERE id = $1', [res.body.id])).rows[0].name).toBe('Con espacios bis');
    expect((await request(app).put(`/api/wallets/${res.body.id}`).send({ name: '   ' })).status).toBe(400);
  });

  it('tampoco choca con una wallet del sistema', async () => {
    const res = await crear('BITVAVO');
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('«Bitvavo»');
  });

  it('renombrar otra wallet a ese nombre con otra caja devuelve 409; a sí misma sí puede cambiarle la caja', async () => {
    const otra = (await crear('Otra sintética')).body.id;
    const res = await request(app).put(`/api/wallets/${otra}`).send({ name: 'aud ledger' });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: MENSAJE });
    expect((await pool.query('SELECT name FROM wallets WHERE id = $1', [otra])).rows[0].name).toBe('Otra sintética');

    const propia = (await pool.query(`SELECT id FROM wallets WHERE name = 'AUD Ledger'`)).rows[0].id;
    expect((await request(app).put(`/api/wallets/${propia}`).send({ name: 'Aud Ledger' })).status).toBe(200);
    expect((await pool.query('SELECT name FROM wallets WHERE id = $1', [propia])).rows[0].name).toBe('Aud Ledger');
    await request(app).put(`/api/wallets/${propia}`).send({ name: 'AUD Ledger' });
  });

  it('crear una wallet nueva al guardar una dirección de retiro también devuelve 409', async () => {
    const res = await request(app).post('/api/wallets/link-address').send({
      newWallet: { name: 'aud ledger', type: 'hardware', color: '#112233' },
      network_id: null, address: '0x' + 'a'.repeat(40),
    });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: MENSAJE });
    expect(await cuantas('aud ledger')).toBe(1);
  });

  it('las renombradas aparecen en la campana hasta que se les cambia el nombre', async () => {
    const id = (await crear('Fria sintética (2)')).body.id;
    await pool.query(`INSERT INTO wallets_renombradas (wallet_id, nombre_anterior, nombre_nuevo) VALUES ($1, 'fria sintética', 'Fria sintética (2)')`, [id]);
    const aviso = async () => ((await request(app).get('/api/settings/notifications')).body as { id: string; message: string }[])
      .find(n => n.id === 'wallets-renombradas');
    expect((await aviso())?.message).toContain('«fria sintética» ahora es «Fria sintética (2)»');

    // Editar otros campos sin cambiar el nombre no quita el aviso.
    await request(app).put(`/api/wallets/${id}`).send({ name: 'Fria sintética (2)', notes: 'x' });
    expect(await aviso()).toBeDefined();

    await request(app).put(`/api/wallets/${id}`).send({ name: 'Fria de casa' });
    expect(await aviso()).toBeUndefined();
  });
});
