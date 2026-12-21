import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Pérdidas no computables (#708), casos de borde. Precios simulados, datos
// sintéticos:
// - 2022: vender FFF con pérdida (-100, computa) y perder GGG sin justificar
//   (-100, no computa).
// - 2023: donar 2 DDD, un lote en ganancia (+100, computa) y otro en pérdida
//   (-100, no computa), y donar EEE con la comisión en BNB (la pérdida de EEE
//   no computa; la del BNB entregado como pago, sí).
// - 2021: perder sin justificar 2 HHH, uno de coste 0, y 1 JJJ de coste 0.
// Compensación de 2023: solo los -100 de FFF de 2022, nunca los de GGG.
const PRECIOS: Record<string, Record<string, number>> = {
  '2022-01': { DDD: 100, FFF: 200, GGG: 100, EEE: 100, BNB: 100 },
  '2022-06': { DDD: 300 },
  '2022-05': { FFF: 100 },
  '2022-08': { GGG: 100 },
  '2023-03': { DDD: 200 },
  '2023-04': { EEE: 50, BNB: 50 },
};
vi.mock('../../modules/prices/binance', () => ({
  getHistoricalPriceEur: vi.fn((asset: string, fecha: Date) => {
    if (asset === 'EUR') return Promise.resolve(1);
    const mes = new Date(fecha).toISOString().slice(0, 7);
    return Promise.resolve(PRECIOS[mes]?.[asset] ?? null);
  }),
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let app: import('express').Express;
let walletId: string;
let donacionDDD: string;
let donacionEEE: string;
let perdidaHHH: string;
let perdidaJJJ: string;

async function tx(
  operation_type: string, timestamp: string, asset: string, amount: number,
  extra: { cost?: [string, number]; fee?: [string, number] } = {},
): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, fee_asset, fee_amount, wallet_id)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8, $9, $10)`,
    [id, operation_type, timestamp, asset, amount, extra.cost?.[0] ?? null, extra.cost?.[1] ?? null, extra.fee?.[0] ?? null, extra.fee?.[1] ?? null, walletId],
  );
  return id;
}

const consumos = async (id: string) => (await db.query(
  `SELECT l.asset, c.fiscal_event_type::text AS t, c.gain_loss_eur::float AS g
   FROM fifo_lot_consumptions c JOIN fifo_lots l ON l.id = c.lot_id
   WHERE c.consuming_transaction_id = $1 ORDER BY l.asset, c.gain_loss_eur DESC`, [id])).rows;

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  const { runFifoEngine } = await import('../../modules/fifo/engine');
  app = (await import('../../app')).default;
  walletId = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  await tx('BUY', '2022-01-10T10:00:00Z', 'DDD', 1, { cost: ['EUR', 100] });
  await tx('BUY', '2022-06-10T10:00:00Z', 'DDD', 1, { cost: ['EUR', 300] });
  await tx('BUY', '2022-01-10T10:00:00Z', 'FFF', 1, { cost: ['EUR', 200] });
  await tx('BUY', '2022-01-10T10:00:00Z', 'GGG', 1, { cost: ['EUR', 100] });
  await tx('BUY', '2022-01-10T10:00:00Z', 'EEE', 1, { cost: ['EUR', 100] });
  await tx('BUY', '2022-01-10T10:00:00Z', 'BNB', 1, { cost: ['EUR', 100] });
  await tx('SELL', '2022-05-01T10:00:00Z', 'FFF', 1, { cost: ['EUR', 100] });
  await tx('LOST', '2022-08-01T10:00:00Z', 'GGG', 1);
  donacionDDD = await tx('GIFT_SENT', '2023-03-01T10:00:00Z', 'DDD', 2);
  donacionEEE = await tx('GIFT_SENT', '2023-04-01T10:00:00Z', 'EEE', 1, { fee: ['BNB', 0.1] });
  await tx('BUY', '2021-01-10T10:00:00Z', 'HHH', 1, { cost: ['EUR', 0] });
  await tx('BUY', '2021-02-10T10:00:00Z', 'HHH', 1, { cost: ['EUR', 40] });
  await tx('BUY', '2021-01-10T10:00:00Z', 'JJJ', 1, { cost: ['EUR', 0] });
  perdidaHHH = await tx('LOST', '2021-08-01T10:00:00Z', 'HHH', 2);
  perdidaJJJ = await tx('LOST', '2021-08-02T10:00:00Z', 'JJJ', 1);
  await runFifoEngine();
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

describe('Pérdidas no computables: casos de borde (#708)', () => {
  it('una donación con un lote en ganancia y otro en pérdida: computa la ganancia, la pérdida no', async () => {
    expect(await consumos(donacionDDD)).toEqual([
      { asset: 'DDD', t: 'GAIN', g: 100 },
      { asset: 'DDD', t: 'NO_COMPUTABLE', g: -100 },
    ]);
  });

  it('una donación con la comisión en otro activo: el BNB de la comisión computa', async () => {
    const c = await consumos(donacionEEE);
    // EEE: 50 - 5 de gasto (la comisión) - 100 de coste.
    expect(c).toEqual([{ asset: 'BNB', t: 'LOSS', g: -5 }, { asset: 'EEE', t: 'NO_COMPUTABLE', g: -55 }]);
  });

  it('una pérdida sin justificar no computa tampoco por sus lotes de coste 0: no va a Renta WEB ni pide clave', async () => {
    expect(await consumos(perdidaHHH)).toEqual([
      { asset: 'HHH', t: 'NO_COMPUTABLE', g: 0 },
      { asset: 'HHH', t: 'NO_COMPUTABLE', g: -40 },
    ]);
    expect(await consumos(perdidaJJJ)).toEqual([{ asset: 'JJJ', t: 'NO_COMPUTABLE', g: 0 }]);
    const ev = (await request(app).get('/api/fiscal/2021/events')).body.fiscalEvents as
      { txId: string; noComputable: boolean; contrapartidaRevisar: boolean; contrapartidaDescripcion: string }[];
    expect(ev).toHaveLength(3);
    expect(ev.every(e => e.noComputable && !e.contrapartidaRevisar)).toBe(true);
    expect(ev[0].contrapartidaDescripcion).not.toContain('revisar');
    const exporta = async (formato: string) => (await request(app).get(`/api/fiscal/2021/export?format=${formato}`)).text;
    expect((await exporta('rentaweb')).split('\r\n')).toHaveLength(1); // solo la cabecera
    const csv = await exporta('csv');
    expect(csv).toContain('JJJ');
    expect(csv).not.toContain('revisar');
  });

  it('el resumen de 2023 separa la parte que computa de la que no', async () => {
    const s = (await request(app).get('/api/fiscal/2023/summary')).body;
    expect(s.totalGanancias).toBeCloseTo(100);
    expect(s.totalPerdidas).toBeCloseTo(-5);
    expect(s.totalNoComputable).toBeCloseTo(-155);
    const ev = (await request(app).get('/api/fiscal/2023/events')).body.fiscalEvents as { txId: string; noComputable: boolean }[];
    expect(ev.filter(e => e.txId === donacionDDD).map(e => e.noComputable).sort()).toEqual([false, true]);
  });

  it('el realizado de Portfolio y las ventas son económicos: incluyen lo no computable y lo dan aparte', async () => {
    const p = (await request(app).get('/api/fifo/realized-pnl')).body;
    const ggg = p.byAsset.find((a: { asset: string }) => a.asset === 'GGG');
    expect([Number(ggg.net_pnl), Number(ggg.no_computable)]).toEqual([-100, -100]);
    expect(p.totalNoComputable).toBeCloseTo(-295);
    const partes = (await request(app).get('/api/fifo/realized-by-asset')).body.filter((r: { asset: string }) => r.asset === 'DDD');
    expect(partes.map((r: { categoria: string; net_eur: number }) => [r.categoria, r.net_eur])).toEqual([['no_computables', -100], ['otros', 100]]);
    const s = (await request(app).get('/api/v1/fifo/sales/DDD')).body;
    expect([s.realizedEur, s.noComputableEur]).toEqual([0, -100]);
  });

  it('el detalle de la operación marca los lotes que no computan', async () => {
    const r = await request(app).get(`/api/v1/transactions/${donacionDDD}/detalle`);
    expect(r.status).toBe(200);
    expect(r.body.fiscal.map((f: { gain_loss_eur: number; no_computable: boolean }) => [f.gain_loss_eur, f.no_computable]).sort()).toEqual([[-100, true], [100, false]]);
  });

  it('la compensación solo arrastra la pérdida computable del año anterior', async () => {
    const cf = (await request(app).get('/api/fiscal/carryforward')).body as {
      detalle: { year: number; netoAntes: number; compensado: number }[];
      origenes: { year: number; original: number }[];
    };
    expect(cf.detalle.find(d => d.year === 2022)!.netoAntes).toBeCloseTo(-100);
    expect(cf.origenes.find(o => o.year === 2022)!.original).toBeCloseTo(100);
    // 2023 computa +100 (DDD) y -5 (BNB de la comisión): 95 se compensan con los 100 de 2022 y quedan 5.
    const d2023 = cf.detalle.find(d => d.year === 2023)!;
    expect(d2023.netoAntes).toBeCloseTo(95);
    expect(d2023.compensado).toBeCloseTo(95);
  });
});
