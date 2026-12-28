import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// #826: el PUT de una dirección es parcial. Editar solo la dirección (como hace
// Ajustes, Wallets) no debe vaciar la red; cambiar la red sí la cambia.
describe('PUT /api/wallets/:id/addresses/:addressId parcial', () => {
  let testDb: TestDatabase;
  let pool: Pool;
  let app: import('express').Express;
  let walletId: string;
  let addressId: string;
  let ethereum: string;
  let bitcoin: string;

  const leer = async () =>
    (await pool.query('SELECT network_id, custom_network, address FROM wallet_addresses WHERE id = $1', [addressId])).rows[0];

  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    ethereum = (await pool.query(`SELECT id FROM networks WHERE name = 'Ethereum'`)).rows[0].id;
    bitcoin = (await pool.query(`SELECT id FROM networks WHERE name = 'Bitcoin'`)).rows[0].id;
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet PUT parcial', 'hardware') RETURNING id`)).rows[0].id;
    addressId = (await pool.query(
      `INSERT INTO wallet_addresses (wallet_id, network_id, address) VALUES ($1, $2, '0xinicial') RETURNING id`,
      [walletId, ethereum]
    )).rows[0].id;
    app = (await import('../app')).default;
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  const put = (body: object) => request(app).put(`/api/wallets/${walletId}/addresses/${addressId}`).send(body);

  it('solo la dirección: conserva la red', async () => {
    const res = await put({ address: '0xeditada' });
    expect(res.status).toBe(200);
    const fila = await leer();
    expect(fila.address).toBe('0xeditada');
    expect(fila.network_id).toBe(ethereum);
  });

  it('solo la red: la cambia y conserva la dirección', async () => {
    const res = await put({ network_id: bitcoin });
    expect(res.status).toBe(200);
    const fila = await leer();
    expect(fila.network_id).toBe(bitcoin);
    expect(fila.address).toBe('0xeditada');
  });

  it('un null explícito vacía el campo', async () => {
    const res = await put({ address: null });
    expect(res.status).toBe(200);
    const fila = await leer();
    expect(fila.address).toBeNull();
    expect(fila.network_id).toBe(bitcoin);
  });

  it('cuerpo vacío: 200 sin cambios, y 404 si la dirección no existe', async () => {
    expect((await put({})).status).toBe(200);
    expect((await leer()).network_id).toBe(bitcoin);
    const otra = await request(app)
      .put(`/api/wallets/${walletId}/addresses/00000000-0000-4000-8000-000000000000`).send({});
    expect(otra.status).toBe(404);
  });

  it('un campo desconocido se rechaza con 400 y no cambia nada', async () => {
    const antes = await leer();
    const res = await put({ address: '0xotra', nombre: 'x' });
    expect(res.status).toBe(400);
    expect(await leer()).toEqual(antes);
  });

  it('network_id que no es un UUID da 400', async () => {
    expect((await put({ network_id: 'no-es-uuid' })).status).toBe(400);
  });

  it('network_id con UUID válido pero de una red inexistente da 400, no 500', async () => {
    const antes = await leer();
    const res = await put({ network_id: '00000000-0000-4000-8000-000000000000' });
    expect(res.status).toBe(400);
    expect(await leer()).toEqual(antes);
  });

  it('una cadena vacía se guarda como NULL', async () => {
    await put({ address: '0xconvalor', custom_network: 'Red propia' });
    const res = await put({ address: '', custom_network: '', custom_explorer_url: '' });
    expect(res.status).toBe(200);
    const fila = (await pool.query(
      'SELECT address, custom_network, custom_explorer_url FROM wallet_addresses WHERE id = $1', [addressId])).rows[0];
    expect(fila).toEqual({ address: null, custom_network: null, custom_explorer_url: null });
  });
});
