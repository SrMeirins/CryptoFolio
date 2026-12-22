import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Pérdidas no computables (#708, art. 33.5 LIRPF). En 2025: donar AAA con
// pérdida (-50, no computa), donar BBB con ganancia (+100, computa), perder
// CCC sin justificar (-100, no computa) y vender AAA con pérdida (-20,
// computa). Neto computable: 80. Precios simulados; datos sintéticos.
vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: vi.fn().mockResolvedValue(undefined),
  prefetchHistoricalPrices: vi.fn().mockResolvedValue(undefined),
  getHistoricalPriceEur: vi.fn((asset: string, fecha: Date) => {
    if (asset === 'EUR') return Promise.resolve(1);
    const antes = new Date(fecha).getTime() < Date.parse('2025-01-01T00:00:00Z');
    const precios: Record<string, [number, number]> = { AAA: [100, 50], BBB: [100, 200], CCC: [100, 100] };
    const p = precios[asset];
    return Promise.resolve(p ? (antes ? p[0] : p[1]) : null);
  }),
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('../../modules/fifo/engine')['runFifoEngine'];
let recalculosTerminados: typeof import('../../modules/fifo/recalculo')['recalculosTerminados'];
let app: import('express').Express;
let walletId: string;
let perdida: string;
let donacionAAA: string;

async function tx(operation_type: string, timestamp: string, asset: string, amount: number, cost?: { asset: string; amount: number }): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, wallet_id)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8)`,
    [id, operation_type, timestamp, asset, amount, cost?.asset ?? null, cost?.amount ?? null, walletId],
  );
  return id;
}

const tipos = async (id: string) => (await db.query(
  `SELECT fiscal_event_type::text AS t, gain_loss_eur::float AS g FROM fifo_lot_consumptions WHERE consuming_transaction_id = $1`, [id])).rows;

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  ({ runFifoEngine } = await import('../../modules/fifo/engine'));
  ({ recalculosTerminados } = await import('../../modules/fifo/recalculo'));
  app = (await import('../../app')).default;
  walletId = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  await tx('BUY', '2024-01-10T10:00:00Z', 'AAA', 2, { asset: 'EUR', amount: 200 });
  await tx('BUY', '2024-01-10T10:00:00Z', 'BBB', 1, { asset: 'EUR', amount: 100 });
  await tx('BUY', '2024-01-10T10:00:00Z', 'CCC', 1, { asset: 'EUR', amount: 100 });
  await tx('BUY', '2024-01-10T10:00:00Z', 'HHH', 3, { asset: 'EUR', amount: 300 });
  donacionAAA = await tx('GIFT_SENT', '2025-03-01T10:00:00Z', 'AAA', 1);
  await tx('GIFT_SENT', '2025-03-01T10:00:00Z', 'BBB', 1);
  perdida = await tx('LOST', '2025-04-01T10:00:00Z', 'CCC', 1);
  await tx('SELL', '2025-05-01T10:00:00Z', 'AAA', 1, { asset: 'EUR', amount: 80 });
  await runFifoEngine();
}, 30000);

afterAll(async () => {
  await recalculosTerminados();
  await pool.end();
  await testDb.teardown();
});

describe('Fiscal con pérdidas no computables (#708)', () => {
  it('el motor marca NO_COMPUTABLE la pérdida de la donación y la de LOST, y GAIN la donación con ganancia', async () => {
    expect(await tipos(donacionAAA)).toEqual([{ t: 'NO_COMPUTABLE', g: -50 }]);
    expect(await tipos(perdida)).toEqual([{ t: 'NO_COMPUTABLE', g: -100 }]);
  });

  it('summary, overview, carryforward y period excluyen la pérdida no computable y la informan aparte', async () => {
    const s = (await request(app).get('/api/fiscal/2025/summary')).body;
    expect(s.totalGanancias).toBeCloseTo(100);
    expect(s.totalPerdidas).toBeCloseTo(-20);
    expect(s.netoPatrimonial).toBeCloseTo(80);
    // El recuento incluye las no computables: cuadra con la tabla de Operaciones.
    expect(s.numOperacionesPatrimoniales).toBe(4);
    expect(s.totalNoComputable).toBeCloseTo(-150);
    expect(s.numNoComputables).toBe(2);

    const o = (await request(app).get('/api/fiscal/overview')).body.find((x: { year: number }) => x.year === 2025);
    expect(o.netoPatrimonial).toBeCloseTo(80);
    expect(o.totalPerdidas).toBeCloseTo(-20);
    expect(o.totalNoComputable).toBeCloseTo(-150);
    expect(o.numOperaciones).toBe(4);
    expect(o.base).toBeCloseTo(80);

    const cf = (await request(app).get('/api/fiscal/carryforward')).body;
    expect(cf.detalle.find((d: { year: number }) => d.year === 2025).netoAntes).toBeCloseTo(80);

    const p = (await request(app).get('/api/fiscal/2025/neto-hasta?hasta=12-31')).body;
    expect(p.neto).toBeCloseTo(80);

    const br = (await request(app).get('/api/fiscal/2025/breakdown')).body;
    // Un activo con solo una pérdida no computable sale con neto 0 y su operación contada (#718): cuadra con el resumen.
    expect(br.find((a: { asset: string }) => a.asset === 'CCC')).toMatchObject({ neto: 0, ganancias: 0, perdidas: 0, operaciones: 1 });
    expect(br.find((a: { asset: string }) => a.asset === 'AAA').neto).toBeCloseTo(-20);
  });

  it('los eventos listan las pérdidas no computables marcadas y sin aviso de recompra', async () => {
    const ev = (await request(app).get('/api/fiscal/2025/events')).body.fiscalEvents as
      { txId: string; noComputable: boolean; perdidaJustificada: boolean; gananciaPerdidaEur: number; posiblePerdidaDiferida: boolean }[];
    expect(ev).toHaveLength(4);
    const d = ev.find(e => e.txId === donacionAAA)!;
    expect(d.noComputable).toBe(true);
    expect(d.gananciaPerdidaEur).toBeCloseTo(-50);
    expect(d.posiblePerdidaDiferida).toBe(false);
    expect(ev.filter(e => e.noComputable)).toHaveLength(2);
    expect(ev.find(e => e.txId === perdida)!.perdidaJustificada).toBe(false);
  });

  it('las exportaciones listan la pérdida no computable aparte, marcada, y Renta WEB no la incluye', async () => {
    const csv = (await request(app).get('/api/fiscal/2025/export?format=csv')).text;
    const cab = csv.split('\r\n')[0];
    expect(cab.endsWith(';Resultado EUR;No computable')).toBe(true);
    const fila = csv.split('\r\n').find(l => l.includes(';CCC;'))!;
    // Resultado real (la regla de la fila se cumple) y marcada como no computable.
    expect(fila.split(';').slice(-6)).toEqual(['0,00', '0,00', '100,00', '0,00', '-100,00', 'Sí']);
    const rw = (await request(app).get('/api/fiscal/2025/export?format=rentaweb')).text;
    expect(rw).not.toContain(';CCC;');
  });

  it('«pérdida justificada» hace computable un LOST y se puede quitar', async () => {
    const r = await request(app).patch(`/api/transactions/${perdida}/perdida-justificada`).send({ justificada: true });
    expect(r.status).toBe(200);
    expect(r.body.success).toBe(true);
    expect(await tipos(perdida)).toEqual([{ t: 'LOSS', g: -100 }]);
    const s = (await request(app).get('/api/fiscal/2025/summary')).body;
    expect(s.netoPatrimonial).toBeCloseTo(-20);
    expect(s.totalNoComputable).toBeCloseTo(-50);
    const ev = (await request(app).get('/api/fiscal/2025/events')).body.fiscalEvents.find((e: { txId: string }) => e.txId === perdida);
    expect(ev.perdidaJustificada).toBe(true);
    expect(ev.noComputable).toBe(false);

    await request(app).patch(`/api/transactions/${perdida}/perdida-justificada`).send({ justificada: false });
    expect(await tipos(perdida)).toEqual([{ t: 'NO_COMPUTABLE', g: -100 }]);
  });

  it('«pérdida justificada» solo se acepta en una pérdida y con un booleano', async () => {
    expect((await request(app).patch(`/api/transactions/${donacionAAA}/perdida-justificada`).send({ justificada: true })).status).toBe(400);
    expect((await request(app).patch(`/api/transactions/${perdida}/perdida-justificada`).send({ justificada: 'si' })).status).toBe(400);
    expect((await request(app).patch(`/api/transactions/${perdida}/perdida-justificada`).send({ justificada: true, extra: 1 })).status).toBe(400);
    expect((await request(app).patch(`/api/transactions/${randomUUID()}/perdida-justificada`).send({ justificada: true })).status).toBe(404);
    expect((await request(app).patch('/api/transactions/abc/perdida-justificada').send({ justificada: true })).status).toBe(400);
    // El 400 de una no pérdida no deja la marca puesta.
    expect((await db.query('SELECT perdida_justificada FROM transactions WHERE id = $1', [donacionAAA])).rows[0].perdida_justificada).toBe(false);
  });

  it('una pérdida se puede dar de alta ya justificada; en otro tipo la marca no se guarda (decisión D)', async () => {
    const alta = (operationType: string, perdidaJustificada: boolean) => request(app).post('/api/transactions/manual')
      .send({ operationType, asset: 'HHH', amount: 1, wallet_id: walletId, timestamp: '2026-02-01T10:00:00Z', perdidaJustificada });
    const r = await alta('LOST', true);
    expect(r.status).toBe(200);
    // El alta y la edición recalculan en segundo plano (#713).
    await recalculosTerminados();
    const id = (await db.query(`SELECT id FROM transactions WHERE asset = 'HHH' AND operation_type = 'LOST'`)).rows[0].id;
    expect((await tipos(id))[0].t).toBe('LOSS');
    // Al editar sin enviar la marca, se conserva.
    expect((await request(app).put(`/api/transactions/${id}`)
      .send({ operationType: 'LOST', asset: 'HHH', amount: 1, wallet_id: walletId, timestamp: '2026-02-01T10:00:00Z', notes: 'robo denunciado' })).status).toBe(200);
    await recalculosTerminados();
    expect((await tipos(id))[0].t).toBe('LOSS');
    const d = await alta('GIFT_SENT', true);
    expect(d.status).toBe(200);
    expect((await db.query(`SELECT perdida_justificada FROM transactions WHERE asset = 'HHH' AND operation_type = 'GIFT_SENT'`)).rows[0].perdida_justificada).toBe(false);
    expect((await request(app).post('/api/transactions/manual')
      .send({ operationType: 'LOST', asset: 'HHH', amount: 1, wallet_id: walletId, timestamp: '2026-02-01T10:00:00Z', perdidaJustificada: 'si' })).status).toBe(400);
  });

  it('editar un LOST a otro tipo quita la marca', async () => {
    await db.query('UPDATE transactions SET perdida_justificada = TRUE WHERE id = $1', [perdida]);
    const r = await request(app).put(`/api/transactions/${perdida}`)
      .send({ operationType: 'GIFT_SENT', asset: 'CCC', amount: 1, wallet_id: walletId, timestamp: '2025-04-01T10:00:00Z' });
    expect(r.status).toBe(200);
    expect((await db.query('SELECT perdida_justificada FROM transactions WHERE id = $1', [perdida])).rows[0].perdida_justificada).toBe(false);
  });
});
