import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Cobertura nueva del fix de fuga de fifoError en los 3 endpoints de
// escritura — antes devolvían (err as Error).message crudo del motor FIFO.
// getHistoricalPriceEur se mockea para no depender de red. El router se
// importa dinámicamente DESPUÉS de fijar DATABASE_URL (ver el comentario
// detallado en modules/csv/confirmImport.test.ts).
const { getHistoricalPriceEurMock } = vi.hoisted(() => ({
  getHistoricalPriceEurMock: vi.fn(() => Promise.resolve(100)),
}));
vi.mock('../../modules/prices/binance', () => ({
  getHistoricalPriceEur: getHistoricalPriceEurMock,
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
}));

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
let walletId: string;
let recalculo: typeof import('../../modules/fifo/recalculo');
// El recálculo va en segundo plano (#713): los tests lo esperan antes de mirar los lotes.
const alDia = () => recalculo.recalculosTerminados();
const pendiente = async () => (await pool.query(`SELECT 1 FROM app_config WHERE key = 'fifo_recalculo_pendiente'`)).rows.length > 0;

describe('routes/transactions — escritura', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });

    const wallet = await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet write test', 'hardware') RETURNING id`);
    walletId = wallet.rows[0].id;

    recalculo = await import('../../modules/fifo/recalculo');
    const { default: router } = await import('./transactionsWrite');
    app = express();
    app.use(express.json());
    app.use('/api/transactions', router);
  });

  afterAll(async () => {
    await alDia();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('POST /manual crea la transacción, responde sin esperar al FIFO y lo recalcula después (#713)', async () => {
    const res = await request(app).post('/api/transactions/manual').send({
      operationType: 'DEPOSIT_CRYPTO',
      asset: 'BTC',
      amount: 1,
      wallet_id: walletId,
      timestamp: '2024-01-01T00:00:00.000Z',
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, recalculando: true, id: expect.any(String) });
    // La marca se confirmó con la escritura: el estado es «en curso», no «ok».
    expect(await pendiente()).toBe(true);
    expect(await recalculo.estadoRecalculo()).toMatchObject({ estado: 'en-curso' });
    await alDia();
    expect(await pendiente()).toBe(false);
    expect((await pool.query('SELECT count(*)::int AS n FROM fifo_lots WHERE open_transaction_id = $1', [res.body.id])).rows[0].n).toBe(1);
  });

  it('POST /manual: si el recálculo falla, la operación queda guardada y el estado en «fallido», sin lotes a medias (#703, #713)', async () => {
    await alDia();
    await pool.query(`INSERT INTO asset_metadata (symbol, name) VALUES ('FALLO', 'Fallo') ON CONFLICT DO NOTHING`);
    const antes = (await pool.query('SELECT count(*)::int AS n FROM fifo_lots')).rows[0].n;
    await pool.query(`ALTER TABLE fifo_lots ADD CONSTRAINT prueba_703_manual CHECK (asset <> 'FALLO')`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await request(app).post('/api/transactions/manual').send({
        operationType: 'DEPOSIT_CRYPTO',
        asset: 'FALLO',
        amount: 1,
        wallet_id: walletId,
        timestamp: '2024-02-01T00:00:00.000Z',
      });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      await alDia();
      expect(await recalculo.estadoRecalculo()).toEqual({ estado: 'fallido' });
      // El registro no lleva el mensaje de la base de datos.
      expect(error.mock.calls.flat().join('\n')).not.toMatch(/FALLO|prueba_703/);
    } finally {
      error.mockRestore();
      await pool.query(`ALTER TABLE fifo_lots DROP CONSTRAINT prueba_703_manual`);
    }
    // Los lotes de la ejecución anterior siguen ahí, sin el de la operación nueva.
    expect((await pool.query('SELECT count(*)::int AS n FROM fifo_lots')).rows[0].n).toBe(antes);
    expect((await pool.query(`SELECT count(*)::int AS n FROM fifo_lots WHERE asset = 'FALLO'`)).rows[0].n).toBe(0);
    expect((await pool.query(`SELECT count(*)::int AS n FROM transactions WHERE asset = 'FALLO'`)).rows[0].n).toBe(1);
    // La siguiente escritura, o «Recalcular las cifras», lo arregla.
    await recalculo.recalcular();
    expect(await recalculo.estadoRecalculo()).toEqual({ estado: 'ok' });
  });

  it('POST /manual responde aunque el recálculo tarde más que el límite del cliente (#713)', async () => {
    await alDia();
    const engine = await import('../../modules/fifo/engine');
    let soltar!: () => void;
    const lento = vi.spyOn(engine, 'runFifoEngine').mockImplementationOnce(() => new Promise(r => { soltar = () => r({ errors: [] } as never); }));
    try {
      const inicio = Date.now();
      const res = await request(app).post('/api/transactions/manual').send({
        operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 0.5, wallet_id: walletId, timestamp: '2024-01-05T00:00:00.000Z',
      });
      expect(res.status).toBe(200);
      expect(res.body.recalculando).toBe(true);
      expect(Date.now() - inicio).toBeLessThan(recalculo.VENTANA_AGRUPAR_MS);
      // El motor sigue sin terminar: la respuesta no lo esperó.
      await vi.waitFor(() => expect(soltar).toBeDefined());
      expect(await recalculo.estadoRecalculo()).toMatchObject({ estado: 'en-curso' });
    } finally {
      soltar?.();
      await alDia();
      lento.mockRestore();
    }
    // El motor simulado no borró la marca: el siguiente recálculo real la quita.
    await recalculo.recalcular();
  });

  it('dos altas seguidas provocan un solo recálculo, que ve las dos (#713)', async () => {
    await alDia();
    const engine = await import('../../modules/fifo/engine');
    const run = vi.spyOn(engine, 'runFifoEngine');
    try {
      const alta = (amount: number) => request(app).post('/api/transactions/manual').send({
        operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount, wallet_id: walletId, timestamp: '2024-01-06T00:00:00.000Z',
      });
      const a = await alta(0.25);
      const b = await alta(0.75);
      await alDia();
      expect(run).toHaveBeenCalledTimes(1);
      const lotes = await pool.query('SELECT open_transaction_id FROM fifo_lots WHERE open_transaction_id = ANY($1)', [[a.body.id, b.body.id]]);
      expect(lotes.rows).toHaveLength(2);
    } finally {
      run.mockRestore();
    }
  });

  it('reintentar un alta con la misma clave de idempotencia no crea un duplicado (#713)', async () => {
    const cuerpo = { operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 0.125, wallet_id: walletId, timestamp: '2024-01-07T00:00:00.000Z' };
    const contar = async () => (await pool.query(`SELECT count(*)::int AS n FROM transactions WHERE amount = 0.125`)).rows[0].n;
    const clave = '5f0c3a2e-1b7d-4c1e-9a55-3f1d2c4b6a01';
    const primera = await request(app).post('/api/transactions/manual').set('Idempotency-Key', clave).send(cuerpo);
    // Dos reintentos a la vez, como al pulsar «Reintentar» tras un corte.
    const [r1, r2] = await Promise.all([
      request(app).post('/api/transactions/manual').set('Idempotency-Key', clave).send(cuerpo),
      request(app).post('/api/transactions/manual').set('Idempotency-Key', clave).send(cuerpo),
    ]);
    expect(primera.status).toBe(200);
    expect(r1.body).toEqual(primera.body);
    expect(r2.body).toEqual(primera.body);
    // Los mismos datos con las claves del cuerpo en otro orden son el mismo alta.
    const alReves = Object.fromEntries(Object.entries(cuerpo).reverse());
    const r3 = await request(app).post('/api/transactions/manual').set('Idempotency-Key', clave).send(alReves);
    expect(r3.body).toEqual(primera.body);
    expect(await contar()).toBe(1);
    // Otra clave es otra operación.
    await request(app).post('/api/transactions/manual').set('Idempotency-Key', 'otra-clave-de-prueba-0001').send(cuerpo);
    expect(await contar()).toBe(2);
    await alDia();
  });

  it('la misma clave con otros datos, o una clave mal formada, se rechaza sin guardar (#713)', async () => {
    const cuerpo = { operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 0.0625, wallet_id: walletId, timestamp: '2024-01-08T00:00:00.000Z' };
    const contar = async () => (await pool.query(`SELECT count(*)::int AS n FROM transactions WHERE amount = 0.0625`)).rows[0].n;
    const clave = 'clave-de-prueba-distinta-0002';
    expect((await request(app).post('/api/transactions/manual').set('Idempotency-Key', clave).send(cuerpo)).status).toBe(200);
    const otra = await request(app).post('/api/transactions/manual').set('Idempotency-Key', clave).send({ ...cuerpo, amount: 0.0626 });
    expect(otra.status).toBe(422);
    const mala = await request(app).post('/api/transactions/manual').set('Idempotency-Key', 'corta').send(cuerpo);
    expect(mala.status).toBe(400);
    expect(await contar()).toBe(1);
    await alDia();
  });

  it('«pérdida justificada» (#708) se guarda en el alta y cuenta como dato para la clave de idempotencia (#713)', async () => {
    const cuerpo = { operationType: 'LOST', asset: 'BTC', amount: 0.001953125, wallet_id: walletId, timestamp: '2024-01-10T00:00:00.000Z', perdidaJustificada: true };
    const clave = 'clave-de-prueba-justificada-0004';
    const enviar = (c: object) => request(app).post('/api/transactions/manual').set('Idempotency-Key', clave).send(c);
    const alta = await enviar(cuerpo);
    expect(alta.status).toBe(200);
    expect((await enviar(cuerpo)).body).toEqual(alta.body);
    expect((await enviar({ ...cuerpo, perdidaJustificada: false })).status).toBe(422);
    const filas = (await pool.query('SELECT perdida_justificada FROM transactions WHERE amount = 0.001953125')).rows;
    expect(filas).toEqual([{ perdida_justificada: true }]);
    await alDia();
  });

  it('un alta rechazada no consume la clave: corregida, se guarda con la misma (#713)', async () => {
    const clave = 'clave-de-prueba-rechazada-0003';
    const cuerpo = { operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 0.03125, wallet_id: walletId, timestamp: '2024-01-09T00:00:00.000Z' };
    const fallida = await request(app).post('/api/transactions/manual').set('Idempotency-Key', clave).send({ ...cuerpo, wallet_id: '00000000-0000-4000-8000-000000000099' });
    expect(fallida.status).toBeGreaterThanOrEqual(400);
    const buena = await request(app).post('/api/transactions/manual').set('Idempotency-Key', clave).send(cuerpo);
    expect(buena.status).toBe(200);
    await alDia();
  });

  it('una comisión con importe y sin activo se rechaza con un mensaje que dice qué hacer (#679)', async () => {
    const otra = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Destino write test', 'exchange') RETURNING id`)).rows[0].id;
    const base = { operationType: 'TRANSFER_INTERNAL', asset: 'BTC', amount: 0.1, wallet_id: walletId, destinationWalletId: otra, timestamp: '2024-02-01T00:00:00.000Z' };
    const antes = (await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n;
    const res = await request(app).post('/api/transactions/manual').send({ ...base, feeAmount: 0.001 });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Falta el activo de la comisión de red: elígelo o deja la comisión a cero');
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM transactions')).rows[0].n).toBe(antes);
    // Con su activo, o con la comisión a cero, se guarda.
    expect((await request(app).post('/api/transactions/manual').send({ ...base, feeAmount: 0.001, feeAsset: 'BTC' })).status).toBe(200);
    expect((await request(app).post('/api/transactions/manual').send({ ...base, feeAmount: 0 })).status).toBe(200);
    // Una fila de comisión usa su activo principal.
    expect((await request(app).post('/api/transactions/manual').send({ operationType: 'FEE_NETWORK', asset: 'BTC', feeAmount: 0.0001, wallet_id: walletId, timestamp: '2024-02-02T00:00:00.000Z' })).status).toBe(200);
  });

  it('al editar, la comisión sin activo también se rechaza (#679)', async () => {
    const tx = await pool.query(`SELECT id, destination_wallet_id FROM transactions WHERE operation_type = 'TRANSFER_INTERNAL' LIMIT 1`);
    const res = await request(app).put(`/api/transactions/${tx.rows[0].id}`).send({
      operationType: 'TRANSFER_INTERNAL', asset: 'BTC', amount: 0.1, feeAmount: 0.002, feeAsset: '',
      wallet_id: walletId, destinationWalletId: tx.rows[0].destination_wallet_id, timestamp: '2024-02-01T00:00:00.000Z',
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Falta el activo de la comisión de red');
  });

  it('PUT /:id edita la transacción y recalcula FIFO en segundo plano', async () => {
    const tx = await pool.query(`SELECT id FROM transactions WHERE asset = 'BTC' LIMIT 1`);
    const res = await request(app).put(`/api/transactions/${tx.rows[0].id}`).send({
      operationType: 'DEPOSIT_CRYPTO',
      asset: 'BTC',
      amount: 2,
      wallet_id: walletId,
      timestamp: '2024-01-01T00:00:00.000Z',
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, recalculando: true, id: tx.rows[0].id });
    await alDia();
    const lote = await pool.query('SELECT quantity_original FROM fifo_lots WHERE open_transaction_id = $1', [tx.rows[0].id]);
    expect(Number(lote.rows[0].quantity_original)).toBe(2);
  });

  it('DELETE /:id solo permite borrar transacciones manuales (403 si no lo es)', async () => {
    const importRes = await pool.query(`INSERT INTO csv_imports (filename, file_hash, exchange) VALUES ('x.csv', 'hash1', 'binance') RETURNING id`);
    const nonManual = await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, manually_added, import_id)
       VALUES ('DEPOSIT_CRYPTO', NOW(), 'ETH', 1, 1, $1, false, $2) RETURNING id`,
      [walletId, importRes.rows[0].id]
    );

    const res = await request(app).delete(`/api/transactions/${nonManual.rows[0].id}`);
    expect(res.status).toBe(403);
  });

  it('PUT /:id: si el recálculo falla, la edición queda guardada y el estado en «fallido» (#703, #713)', async () => {
    await alDia();
    const tx = await pool.query(`SELECT id FROM transactions WHERE asset = 'BTC' AND manually_added LIMIT 1`);
    await pool.query(`ALTER TABLE fifo_lots ADD CONSTRAINT prueba_703_put CHECK (false) NOT VALID`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await request(app).put(`/api/transactions/${tx.rows[0].id}`).send({
        operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 3, wallet_id: walletId, timestamp: '2024-01-01T00:00:00.000Z',
      });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      await alDia();
      expect(await recalculo.estadoRecalculo()).toEqual({ estado: 'fallido' });
    } finally {
      error.mockRestore();
      await pool.query(`ALTER TABLE fifo_lots DROP CONSTRAINT prueba_703_put`);
    }
    const guardada = await pool.query('SELECT amount FROM transactions WHERE id = $1', [tx.rows[0].id]);
    expect(Number(guardada.rows[0].amount)).toBe(3);
    await recalculo.recalcular();
  });

  it('DELETE /:id: si el recálculo falla, la operación queda borrada y el estado en «fallido», sin cifras a medias (#703, #713)', async () => {
    // Estado consistente de partida: compra y venta manuales con su consumo.
    const compra = await request(app).post('/api/transactions/manual').send({
      operationType: 'BUY_FIAT', asset: 'ETH', amount: 2, costAmount: 200, costAsset: 'EUR', wallet_id: walletId, timestamp: '2024-03-01T00:00:00.000Z',
    });
    expect(compra.body.success).toBe(true);
    const venta = await request(app).post('/api/transactions/manual').send({
      operationType: 'SELL_FIAT', asset: 'ETH', amount: 1, costAmount: 150, costAsset: 'EUR', wallet_id: walletId, timestamp: '2024-04-01T00:00:00.000Z',
    });
    expect(venta.body.success).toBe(true);
    await alDia();
    const ventaId = venta.body.id;
    expect((await pool.query('SELECT count(*)::int AS n FROM fifo_lot_consumptions WHERE consuming_transaction_id = $1', [ventaId])).rows[0].n).toBeGreaterThan(0);

    // Cualquier lote nuevo viola la restricción: el recálculo falla siempre.
    await pool.query(`ALTER TABLE fifo_lots ADD CONSTRAINT prueba_703_delete CHECK (false) NOT VALID`);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await request(app).delete(`/api/transactions/${ventaId}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ success: true, recalculando: true });
      await alDia();
      // La marca sigue: las páginas ocultan las cifras y ofrecen recalcular.
      expect(await recalculo.estadoRecalculo()).toEqual({ estado: 'fallido' });
    } finally {
      error.mockRestore();
      await pool.query(`ALTER TABLE fifo_lots DROP CONSTRAINT prueba_703_delete`);
    }
    expect((await pool.query('SELECT id FROM transactions WHERE id = $1', [ventaId])).rows).toHaveLength(0);
    expect((await pool.query('SELECT count(*)::int AS n FROM fifo_lot_consumptions WHERE consuming_transaction_id = $1', [ventaId])).rows[0].n).toBe(0);
    await recalculo.recalcular();
    expect(await recalculo.estadoRecalculo()).toEqual({ estado: 'ok' });
  });

  it('DELETE /:id con un recálculo en marcha responde 409 al momento sin borrar nada (#713)', async () => {
    const alta = await request(app).post('/api/transactions/manual').send({
      operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 0.015625, wallet_id: walletId, timestamp: '2024-01-11T00:00:00.000Z',
    });
    await alDia();
    // Otro recálculo tiene el motor.
    const otro = await pool.connect();
    try {
      await otro.query('BEGIN');
      await otro.query(`SELECT pg_advisory_xact_lock(hashtext('cryptotracker:fifo_engine'))`);
      const inicio = Date.now();
      const res = await request(app).delete(`/api/transactions/${alta.body.id}`);
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('Hay un recálculo en curso, inténtalo en unos segundos');
      expect(Date.now() - inicio).toBeLessThan(2000);
      expect((await pool.query('SELECT id FROM transactions WHERE id = $1', [alta.body.id])).rows).toHaveLength(1);
      expect(await pendiente()).toBe(false);
    } finally {
      await otro.query('COMMIT');
      otro.release();
    }
    // Ya sin recálculo, se borra.
    expect((await request(app).delete(`/api/transactions/${alta.body.id}`)).status).toBe(200);
    await alDia();
  });

  it('un alta durante un recálculo no espera a que termine, y la marca sigue puesta para el siguiente (#713)', async () => {
    await alDia();
    const rendimiento = await import('../../modules/fifo/precioRendimiento');
    const original = rendimiento.guardarPreciosRendimiento;
    let soltar!: () => void;
    const parado = new Promise<void>(r => { soltar = r; });
    let llegado = false;
    // El motor real se detiene en su último paso, con su transacción abierta.
    const espia = vi.spyOn(rendimiento, 'guardarPreciosRendimiento').mockImplementationOnce(async (...args) => {
      llegado = true;
      await parado;
      return original(...args);
    });
    await pool.query(`INSERT INTO app_config (key, value) VALUES ('fifo_recalculo_pendiente', 'previa')
                      ON CONFLICT (key) DO UPDATE SET value = 'previa'`);
    const enMarcha = recalculo.recalcular();
    try {
      await vi.waitFor(() => expect(llegado).toBe(true), { timeout: 10000 });
      const inicio = Date.now();
      const res = await request(app).post('/api/transactions/manual').send({
        operationType: 'DEPOSIT_CRYPTO', asset: 'BTC', amount: 0.0078125, wallet_id: walletId, timestamp: '2024-01-12T00:00:00.000Z',
      });
      expect(res.status).toBe(200);
      expect(Date.now() - inicio).toBeLessThan(2000);
    } finally {
      soltar();
      await enMarcha;
      espia.mockRestore();
    }
    // El recálculo que ya corría no vio el alta: no quita la marca.
    expect(await pendiente()).toBe(true);
    await alDia();
    expect(await pendiente()).toBe(false);
  });

  it('DELETE /:id borra una transacción manual y recalcula FIFO', async () => {
    const tx = await pool.query(`SELECT id FROM transactions WHERE asset = 'BTC' LIMIT 1`);
    const res = await request(app).delete(`/api/transactions/${tx.rows[0].id}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const check = await pool.query('SELECT id FROM transactions WHERE id = $1', [tx.rows[0].id]);
    expect(check.rows).toHaveLength(0);
    await alDia();
    expect(await pendiente()).toBe(false);
  });
});
