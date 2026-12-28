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
});
