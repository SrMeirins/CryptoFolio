import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Devolución de margen con comisión (#879): la comisión consume lotes y
// computa como en processFee, y la vista previa coincide con lo que guarda el
// motor. Cada caso usa su propia wallet con 10 BTC a 50 EUR, 2 BNB a 10 EUR y
// 5 BTC de deuda. Precio simulado de 100 EUR por unidad. Datos sintéticos.

vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
}));

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;
const alDia = async () => (await import('../../modules/fifo/recalculo')).recalculosTerminados();

interface Consumo { cantidad: number; tipoFiscal: string; ingresosEur: number; costeEur: number; gananciaPerdidaEur: number }
const ordenar = (l: Consumo[]) => [...l].sort((a, b) => a.tipoFiscal.localeCompare(b.tipoFiscal) || a.cantidad - b.cantidad);

async function walletConDeuda(nombre: string): Promise<string> {
  const id = (await pool.query(`INSERT INTO wallets (name, type) VALUES ($1, 'exchange') RETURNING id`, [nombre])).rows[0].id;
  for (const op of [
    { operationType: 'BUY', asset: 'BTC', amount: 10, costAsset: 'EUR', costAmount: 500, timestamp: '2024-01-01T12:00:00.000Z' },
    { operationType: 'BUY', asset: 'BNB', amount: 2, costAsset: 'EUR', costAmount: 20, timestamp: '2024-01-01T13:00:00.000Z' },
    { operationType: 'MARGIN_BORROW', asset: 'BTC', amount: 5, costAsset: 'EUR', costAmount: 500, timestamp: '2024-01-02T12:00:00.000Z' },
  ]) {
    const r = await request(app).post('/api/transactions/manual').send({ wallet_id: id, ...op });
    expect(r.status).toBe(200);
    await alDia();
  }
  return id;
}

/** Vista previa, guardado y consumos que deja el motor para esa operación. */
async function previaYGuardado(op: Record<string, unknown>) {
  const previa = await request(app).post('/api/transactions/manual/preview').send(op);
  expect(previa.status).toBe(200);
  const guardada = await request(app).post('/api/transactions/manual').send(op);
  expect(guardada.status).toBe(200);
  await alDia();
  const filas = (await pool.query(
    `SELECT l.asset, c.quantity_consumed, c.fiscal_event_type, c.proceeds_eur, c.cost_basis_consumed_eur, c.gain_loss_eur
     FROM fifo_lot_consumptions c JOIN fifo_lots l ON l.id = c.lot_id WHERE c.consuming_transaction_id = $1`, [guardada.body.id])).rows;
  const motor = filas.map(r => ({
    asset: String(r.asset), cantidad: Number(r.quantity_consumed), tipoFiscal: String(r.fiscal_event_type),
    ingresosEur: Number(r.proceeds_eur), costeEur: Number(r.cost_basis_consumed_eur), gananciaPerdidaEur: Number(r.gain_loss_eur),
  }));
  return { efecto: previa.body.efecto, motor, id: guardada.body.id as string };
}

const repay = (walletId: string, extra: Record<string, unknown>) => ({
  operationType: 'MARGIN_REPAY', asset: 'BTC', amount: 5, wallet_id: walletId, timestamp: '2024-01-03T12:00:00.000Z', ...extra,
});

describe('MARGIN_REPAY con comisión (#879)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    app = (await import('../../app')).default;
  });

  afterAll(async () => {
    await alDia();
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('comisión en el mismo activo: consume 0,1 BTC con efecto, y la vista previa coincide con el motor', async () => {
    const w = await walletConDeuda('Margen comisión BTC');
    const { efecto, motor } = await previaYGuardado(repay(w, { feeAsset: 'BTC', feeAmount: 0.1 }));

    const fiscales = motor.filter(c => c.tipoFiscal !== 'NONE');
    expect(fiscales).toHaveLength(1);
    expect(fiscales[0]).toMatchObject({ asset: 'BTC', cantidad: 0.1, tipoFiscal: 'GAIN' });
    expect(fiscales[0].ingresosEur).toBeCloseTo(10, 6);
    expect(fiscales[0].gananciaPerdidaEur).toBeCloseTo(5, 6);
    // El principal sigue sin efecto fiscal: 5 BTC NONE.
    expect(motor.filter(c => c.tipoFiscal === 'NONE').reduce((s, c) => s + c.cantidad, 0)).toBeCloseTo(5, 9);

    expect(efecto.ingresosEur).toBeCloseTo(10, 6);
    expect(efecto.gananciaPerdidaEur).toBeCloseTo(5, 6);
    expect(ordenar(efecto.consumos).map(({ cantidad, tipoFiscal, gananciaPerdidaEur }: Consumo) => ({ cantidad, tipoFiscal, gananciaPerdidaEur })))
      .toEqual(ordenar(motor).map(({ cantidad, tipoFiscal, gananciaPerdidaEur }) => ({ cantidad, tipoFiscal, gananciaPerdidaEur })));
  });

  it('comisión en otro activo: consume 0,5 BNB con efecto, y la vista previa coincide con el motor', async () => {
    const w = await walletConDeuda('Margen comisión BNB');
    const { efecto, motor, id } = await previaYGuardado(repay(w, { feeAsset: 'BNB', feeAmount: 0.5 }));

    const fiscales = motor.filter(c => c.tipoFiscal !== 'NONE');
    expect(fiscales).toHaveLength(1);
    expect(fiscales[0]).toMatchObject({ asset: 'BNB', cantidad: 0.5, tipoFiscal: 'GAIN' });
    expect(fiscales[0].ingresosEur).toBeCloseTo(50, 6);
    expect(fiscales[0].costeEur).toBeCloseTo(5, 6);
    expect(fiscales[0].gananciaPerdidaEur).toBeCloseTo(45, 6);

    expect(efecto.ingresosEur).toBeCloseTo(50, 6);
    expect(efecto.gananciaPerdidaEur).toBeCloseTo(45, 6);
    expect(ordenar(efecto.consumos).map(({ cantidad, tipoFiscal, gananciaPerdidaEur }: Consumo) => ({ cantidad, tipoFiscal, gananciaPerdidaEur })))
      .toEqual(ordenar(motor).map(({ cantidad, tipoFiscal, gananciaPerdidaEur }) => ({ cantidad, tipoFiscal, gananciaPerdidaEur })));

    // El detalle rotula el consumo de BNB con efecto como comisión, no como intereses
    // (el FIFO global puede además reubicar BNB de la wallet de otro caso, sin efecto).
    const detalle = (await request(app).get(`/api/v1/transactions/${id}/detalle`)).body;
    const bnb = detalle.fifo.consumed.filter((c: { asset: string; fiscal_event_type: string }) => c.asset === 'BNB' && c.fiscal_event_type !== 'NONE');
    expect(bnb.map((c: { role: string }) => c.role)).toEqual(['comision']);
    expect(bnb.map((c: { fee_payment: string }) => c.fee_payment)).toEqual(['aparte']);

    // Fiscal marca la misma fila como pago de comisión (#879): mismo criterio que el detalle.
    const lista = (await request(app).get('/api/fiscal/2024/events')).body.fiscalEvents as { txId: string; activoTransmitido: string; pagoComision: string | null }[];
    expect(lista.filter(e => e.txId === id).map(e => [e.activoTransmitido, e.pagoComision])).toEqual([['BNB', 'aparte']]);
  });

  it('intereses y comisión en el mismo activo: computan los dos', async () => {
    const w = await walletConDeuda('Margen intereses y comisión');
    const { efecto, motor } = await previaYGuardado(repay(w, { amount: 6, feeAsset: 'BTC', feeAmount: 0.1 }));
    const fiscal = motor.filter(c => c.tipoFiscal !== 'NONE').reduce((s, c) => s + c.cantidad, 0);
    expect(fiscal).toBeCloseTo(1.1, 9);
    expect(efecto.ingresosEur).toBeCloseTo(110, 6);
  });

  it('comisión en euros: no hay lotes que consumir ni efecto fiscal', async () => {
    const w = await walletConDeuda('Margen comisión EUR');
    const { efecto, motor } = await previaYGuardado(repay(w, { feeAsset: 'EUR', feeAmount: 2 }));
    expect(motor.every(c => c.tipoFiscal === 'NONE')).toBe(true);
    expect(efecto.ingresosEur).toBe(0);
    expect(efecto.errores).toEqual([]);
  });
});
