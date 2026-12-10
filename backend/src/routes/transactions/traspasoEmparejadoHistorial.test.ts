import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Historial con un traspaso cuyos dos lados están registrados (#681): el
// depósito emparejado no es una entrada en los flujos del resumen, como en
// capitalFlows, y su fila y su detalle dicen de qué salida es la llegada.
// Datos sintéticos; precio de mercado fijo de 100 por unidad.
vi.mock('../../modules/prices/binance', () => ({
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

let testDb: TestDatabase;
let pool: typeof import('../../db/client')['pool'];
let app: express.Express;
const ids: Record<string, string> = {};
const W = { origen: '', destino: '' };

async function tx(key: string, f: { op: string; ts: string; asset: string; amount: number; cost?: number; wallet: string; dest?: string }) {
  ids[key] = randomUUID();
  await pool.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, wallet_id, destination_wallet_id, destination_pending, account)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8, $9, FALSE, 'Spot')`,
    [ids[key], f.op, f.ts, f.asset, f.amount, f.cost ? 'EUR' : null, f.cost ?? null, f.wallet, f.dest ?? null],
  );
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  pool = (await import('../../db/client')).pool;
  W.origen = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  W.destino = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Exchange sintético', 'exchange') RETURNING id`)).rows[0].id;
  await tx('compra', { op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'AAA', amount: 1, cost: 50, wallet: W.origen });
  await tx('retirada', { op: 'WITHDRAW', ts: '2024-02-01T10:00:00Z', asset: 'AAA', amount: 1, wallet: W.origen, dest: W.destino });
  await tx('llegada', { op: 'DEPOSIT_CRYPTO', ts: '2024-02-01T10:20:00Z', asset: 'AAA', amount: 1, wallet: W.destino });
  await tx('compraC', { op: 'BUY', ts: '2024-01-01T00:00:00Z', asset: 'CCC', amount: 1, cost: 50, wallet: W.origen });
  await tx('retiradaC', { op: 'WITHDRAW', ts: '2024-02-05T10:00:00Z', asset: 'CCC', amount: 1, wallet: W.origen, dest: W.destino });
  await tx('llegadaC', { op: 'DEPOSIT_CRYPTO', ts: '2024-02-05T10:20:00Z', asset: 'CCC', amount: 0.995, wallet: W.destino });
  await tx('suelto', { op: 'DEPOSIT_CRYPTO', ts: '2024-03-01T10:00:00Z', asset: 'BBB', amount: 3, wallet: W.destino });
  // Con precio del día, el depósito emparejado tendría valor estimado y contaría si no se excluyera.
  await pool.query(`INSERT INTO price_cache (asset, price_eur, price_date) VALUES ('AAA', 100, '2024-02-01')`);
  const { runFifoEngine } = await import('../../modules/fifo/engine');
  await runFifoEngine();
  const { default: router } = await import('./index');
  app = express();
  const { default: detalle } = await import('./transactionDetail');
  app.use('/api/transactions', router);
  app.use('/api/transactions', detalle);
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

describe('Historial con traspaso emparejado (#681)', () => {
  it('el depósito emparejado no suma en las entradas; el suelto sí', async () => {
    const res = await request(app).get('/api/transactions?type=DEPOSIT_CRYPTO');
    expect(res.status).toBe(200);
    expect(res.body.flows.EUR.entradas).toBeCloseTo(300, 6);
  });

  it('la fila del depósito emparejado lleva su salida y la wallet de origen', async () => {
    const res = await request(app).get('/api/transactions?type=DEPOSIT_CRYPTO');
    const llegada = res.body.transactions.find((t: { id: string }) => t.id === ids.llegada);
    expect(llegada.traspaso_salida_id).toBe(ids.retirada);
    expect(llegada.traspaso_origen_wallet_name).toBe('Binance Spot');
    const suelto = res.body.transactions.find((t: { id: string }) => t.id === ids.suelto);
    expect(suelto.traspaso_salida_id).toBeNull();
  });

  it('la fila de la salida lleva su llegada y la comisión implícita si la hay', async () => {
    const res = await request(app).get('/api/transactions?type=WITHDRAW');
    const sin = res.body.transactions.find((t: { id: string }) => t.id === ids.retirada);
    expect(sin.traspaso_llegada_id).toBe(ids.llegada);
    expect(sin.comision_implicita).toBeNull();
    const con = res.body.transactions.find((t: { id: string }) => t.id === ids.retiradaC);
    expect(con.traspaso_llegada_id).toBe(ids.llegadaC);
    expect(con.comision_implicita).toBeCloseTo(0.005, 9);
  });

  it('el detalle también lo indica', async () => {
    const res = await request(app).get(`/api/transactions/${ids.llegada}/detalle`);
    expect(res.status).toBe(200);
    expect(res.body.transaction.traspaso_salida_id).toBe(ids.retirada);
    expect(res.body.fifo.opened).toEqual([]); // no abre lote
  });

  it('el detalle enlaza la llegada con su salida y la salida con su llegada (#693)', async () => {
    const llegada = (await request(app).get(`/api/transactions/${ids.llegada}/detalle`)).body.traspaso;
    expect(llegada).toMatchObject({ rol: 'llegada', comision_implicita: 0, con: { id: ids.retirada, operation_type: 'WITHDRAW', wallet_name: 'Binance Spot' } });
    const salida = (await request(app).get(`/api/transactions/${ids.retirada}/detalle`)).body.traspaso;
    expect(salida).toMatchObject({ rol: 'salida', con: { id: ids.llegada, operation_type: 'DEPOSIT_CRYPTO', wallet_name: 'Exchange sintético' } });
  });

  it('con comisión implícita, la salida la lleva en el vínculo (#693)', async () => {
    const salida = (await request(app).get(`/api/transactions/${ids.retiradaC}/detalle`)).body.traspaso;
    expect(salida.rol).toBe('salida');
    expect(salida.comision_implicita).toBeCloseTo(0.005, 9);
    expect(salida.con.id).toBe(ids.llegadaC);
  });

  it('un depósito suelto no tiene vínculo (#693)', async () => {
    expect((await request(app).get(`/api/transactions/${ids.suelto}/detalle`)).body.traspaso).toBeNull();
  });
});
