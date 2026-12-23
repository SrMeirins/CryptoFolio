import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { Pool } from 'pg';
import type { Response as RespuestaSuperagent } from 'superagent';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import type { ExcelJsBuffer } from '../../test/exceljs';

// Coherencia de los recuentos (#718): una operación es una transacción y un
// activo. Tarjeta, resumen, desglose, mensual, exportaciones y declaración dan
// el mismo número; los lotes consumidos y los cobros de rendimientos van
// aparte. Datos sintéticos de 2023:
//   venta de BTC que consume 3 lotes (1 operación, 3 lotes),
//   venta de BTC de 1 lote, venta de ETH con pérdida (1 lote),
//   donación de BTC con un lote en ganancia y otro no computable (1 operación, 2 lotes)
//   y 2 cobros de staking.
// Total: 4 operaciones, 7 lotes consumidos y 2 cobros.
const binario = (response: RespuestaSuperagent, callback: (e: Error | null, b: Buffer) => void) => {
  const chunks: Buffer[] = [];
  response.on('data', (chunk: Buffer) => chunks.push(chunk));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
};

const YEAR = 2023;
let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
let walletId: string;
let seq = 0;

async function consumo(txOp: string, asset: string, tipos: ('GAIN' | 'LOSS' | 'NO_COMPUTABLE')[], mes = 3) {
  const at = `${YEAR}-${String(mes).padStart(2, '0')}-${String(10 + (seq++ % 15))}T10:00:00Z`;
  const tx = (await pool.query(
    `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id) VALUES ($1::operation_type, $2, $3, 1, 1, $4) RETURNING id`,
    [txOp, at, asset, walletId])).rows[0].id;
  for (const t of tipos) {
    const buy = (await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id) VALUES ('BUY', $1, $2, 1, 1, $3) RETURNING id`,
      [`${YEAR - 1}-01-01T00:00:00Z`, asset, walletId])).rows[0].id;
    const lot = (await pool.query(
      `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, open_transaction_id, opened_at, wallet_id, is_closed)
       VALUES ($1, 1, 0, 10, 10, $2, $3, $4, TRUE) RETURNING id`, [asset, buy, `${YEAR - 1}-01-01T00:00:00Z`, walletId])).rows[0].id;
    const g = t === 'GAIN' ? 5 : -5;
    await pool.query(
      `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
       VALUES ($1, $2, 1, 10, $3, $4, $5::fiscal_event_type, $6)`, [lot, tx, 10 + g, g, t, at]);
  }
}

describe('Coherencia de los recuentos de operaciones (#718)', () => {
  beforeAll(async () => {
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet recuentos', 'hardware') RETURNING id`)).rows[0].id;
    await consumo('SELL', 'BTC', ['GAIN', 'GAIN', 'LOSS']);
    await consumo('SELL', 'BTC', ['GAIN'], 4);
    await consumo('SELL', 'ETH', ['LOSS'], 4);
    await consumo('GIFT_SENT', 'BTC', ['GAIN', 'NO_COMPUTABLE'], 5);
    for (const valor of [3, 4]) {
      await pool.query(
        `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, price_per_unit)
         VALUES ('STAKING_REWARD', $1, 'ETH', 1, 1, $2, $3)`, [`${YEAR}-06-01T10:00:00Z`, walletId, valor]);
    }
    app = (await import('../../app')).default;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('tarjeta, resumen, desglose, mensual y neto hasta una fecha dan las mismas operaciones', async () => {
    const summary = (await request(app).get(`/api/fiscal/${YEAR}/summary`)).body;
    expect(summary.numOperacionesPatrimoniales).toBe(4);
    expect(summary.numLotesConsumidos).toBe(7);
    expect(summary.numRendimientos).toBe(2);

    const overview = (await request(app).get('/api/fiscal/overview')).body.find((o: { year: number }) => o.year === YEAR);
    expect(overview.numOperaciones).toBe(4);

    const desglose = (await request(app).get(`/api/fiscal/${YEAR}/breakdown`)).body as { asset: string; operaciones: number }[];
    expect(Object.fromEntries(desglose.map(a => [a.asset, a.operaciones]))).toEqual({ BTC: 3, ETH: 1 });
    expect(desglose.reduce((s, a) => s + a.operaciones, 0)).toBe(4);

    const meses = (await request(app).get(`/api/fiscal/${YEAR}/monthly`)).body.meses as { operacionesMes: number }[];
    expect(meses.reduce((s, m) => s + m.operacionesMes, 0)).toBe(4);

    const hasta = (await request(app).get(`/api/fiscal/${YEAR}/neto-hasta?hasta=12-31`)).body;
    expect(hasta.operaciones).toBe(4);
  });

  it('Excel y PDF rotulan aparte operaciones, lotes consumidos y cobros de rendimientos', async () => {
    const xlsx = await request(app).get(`/api/fiscal/${YEAR}/export?format=excel`).buffer().parse(binario);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as unknown as ExcelJsBuffer);
    const hoja = wb.getWorksheet('Resumen')!;
    const celda = (rotulo: string) => hoja.getRows(1, hoja.rowCount)!.find(r => r.getCell(1).value === rotulo)!.getCell(2).value;
    expect(celda('Operaciones')).toBe(4);
    expect(celda('Lotes consumidos')).toBe(7);
    expect(celda('Cobros de rendimientos')).toBe(2);
  });

  it('la declaración guarda operaciones y cobros por separado y lee una antigua sin compararlos', async () => {
    const put = await request(app).put(`/api/fiscal/${YEAR}/declaracion/renta`).send({});
    expect(put.status).toBe(200);
    expect(put.body.cifras).toMatchObject({ operaciones: 4, numRendimientos: 2 });
    let lista = (await request(app).get('/api/fiscal/declaraciones')).body;
    expect(lista[0].cambios).toEqual([]);

    // Marca guardada antes de #718: «operaciones» sumaba lotes y cobros y no había `numRendimientos`.
    const sinRecuentos: Record<string, number> = { ...put.body.cifras };
    delete sinRecuentos.operaciones;
    delete sinRecuentos.numRendimientos;
    await pool.query(`UPDATE fiscal_declaraciones SET cifras = $1 WHERE ejercicio = $2 AND tipo = 'renta'`, [JSON.stringify({ ...sinRecuentos, operaciones: 9 }), YEAR]);
    lista = (await request(app).get('/api/fiscal/declaraciones')).body;
    expect(lista[0].cifras.operaciones).toBe(9);
    expect(lista[0].cambios).toEqual([]);
  });
});
