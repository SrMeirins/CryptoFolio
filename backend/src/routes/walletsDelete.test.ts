import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Borrado de wallets (#711): con operaciones no se borra y se dice cuántas. Datos sintéticos.
let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;

describe('routes/wallets — borrado (#711)', () => {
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

  const nueva = async (name: string) =>
    (await pool.query(`INSERT INTO wallets (name, type) VALUES ($1, 'hardware') RETURNING id`, [name])).rows[0].id as string;
  const existe = async (id: string) => (await pool.query('SELECT 1 FROM wallets WHERE id = $1', [id])).rows.length === 1;

  it('con operaciones como origen responde 409 con el recuento y no borra', async () => {
    const id = await nueva('Origen sintética');
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id) VALUES
       ('BUY', '2025-01-01T10:00:00Z', 'SINT', 1, 1, $1),
       ('WITHDRAW', '2025-03-01T10:00:00Z', 'SINT', 1, 1, $1)`, [id]);
    const res = await request(app).delete(`/api/wallets/${id}`);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'Tiene 2 operaciones: reasígnalas o bórralas antes', operations: 2 });
    expect(await existe(id)).toBe(true);
  });

  it('con una operación como destino responde 409, en singular', async () => {
    const origen = await nueva('Otra sintética');
    const destino = await nueva('Destino sintética');
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, destination_wallet_id)
       VALUES ('TRANSFER_INTERNAL', '2025-02-01T10:00:00Z', 'SINT', 1, 1, $1, $2)`, [origen, destino]);
    const res = await request(app).delete(`/api/wallets/${destino}`);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'Tiene 1 operación: reasígnala o bórrala antes', operations: 1 });
    expect(await existe(destino)).toBe(true);
  });

  it('el recuento va con el separador de miles de es-ES, como en el botón', async () => {
    const id = await nueva('Muchas sintética');
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id)
       SELECT 'BUY', '2025-01-01T10:00:00Z', 'SINT', 1, 1, $1 FROM generate_series(1, 1234)`, [id]);
    const res = await request(app).delete(`/api/wallets/${id}`);
    expect(res.body).toEqual({ error: 'Tiene 1.234 operaciones: reasígnalas o bórralas antes', operations: 1234 });
  });

  it('añadir una red a una wallet ya borrada responde 404 con el motivo, no 500', async () => {
    const res = await request(app).post('/api/wallets/00000000-0000-0000-0000-000000000000/addresses')
      .send({ custom_network: 'Red sintética' });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'La wallet ya no existe: puede que se haya borrado' });
  });

  it('sin operaciones responde 204 y se lleva sus direcciones', async () => {
    const id = await nueva('Vacía sintética');
    await pool.query(`INSERT INTO wallet_addresses (wallet_id, custom_network, address) VALUES ($1, 'Red sintética', 'dir-sint')`, [id]);
    const res = await request(app).delete(`/api/wallets/${id}`);
    expect(res.status).toBe(204);
    expect(await existe(id)).toBe(false);
    expect((await pool.query('SELECT 1 FROM wallet_addresses WHERE wallet_id = $1', [id])).rows).toHaveLength(0);
  });

  it('si queda otra referencia que lo impide, responde 409 sin filtrar detalles de la base de datos', async () => {
    const operaciones = await nueva('Con operación sintética');
    const lotes = await nueva('Con lote sintético');
    const tx = (await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id)
       VALUES ('BUY', '2025-01-01T10:00:00Z', 'SINT', 1, 1, $1) RETURNING id`, [operaciones])).rows[0].id;
    await pool.query(
      `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, open_transaction_id, opened_at, wallet_id)
       VALUES ('SINT', 1, 1, 1, 1, $1, '2025-01-01T10:00:00Z', $2)`, [tx, lotes]);
    const res = await request(app).delete(`/api/wallets/${lotes}`);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('La wallet tiene datos asociados: ejecuta el FIFO en Ajustes, Datos, Mantenimiento y vuelve a intentarlo');
    expect(JSON.stringify(res.body)).not.toMatch(/fifo_lots|constraint|foreign/i);
    expect(await existe(lotes)).toBe(true);
  });

  it('si sus lotes aún se están rehaciendo tras borrar operaciones, lo dice en lugar de pedir el FIFO (#713)', async () => {
    const operaciones = await nueva('Con operación sintética 713');
    const lotes = await nueva('Con lote sintético 713');
    const tx = (await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id)
       VALUES ('BUY', '2025-01-01T10:00:00Z', 'SINT', 1, 1, $1) RETURNING id`, [operaciones])).rows[0].id;
    await pool.query(
      `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, open_transaction_id, opened_at, wallet_id)
       VALUES ('SINT', 1, 1, 1, 1, $1, '2025-01-01T10:00:00Z', $2)`, [tx, lotes]);
    // Sin red ni motor real: solo importa que el recálculo esté en marcha.
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    const engine = await import('../modules/fifo/engine');
    const motor = vi.spyOn(engine, 'runFifoEngine').mockResolvedValue({ errors: [] } as never);
    const recalculo = await import('../modules/fifo/recalculo');
    const { marcarRecalculoPendiente } = await import('../modules/fifo/recalculoPendiente');
    await marcarRecalculoPendiente(pool);
    const hecha = recalculo.programarRecalculo('de prueba');
    const res = await request(app).delete(`/api/wallets/${lotes}`);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('Se están recalculando las cifras tras borrar sus operaciones: vuelve a intentarlo cuando termine');
    await hecha;
    motor.mockRestore();
    vi.unstubAllEnvs();
    await pool.query(`DELETE FROM app_config WHERE key = 'fifo_recalculo_pendiente'`);
  });
});
