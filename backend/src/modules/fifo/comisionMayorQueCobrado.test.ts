import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { textoComisionMayor } from './comisionMayor';
import { getHistoricalPriceEur } from '../prices/binance';

// Comisión mayor que lo cobrado (#704): una venta de polvo cuya comisión vale
// más que lo obtenido. La transmisión se acota a 0, el exceso cuenta como gasto
// de la misma operación (entra en su pérdida) y el recálculo sigue. Precios
// simulados: BNB 500, USDT 1, DUST 0,01, resto 100. Datos sintéticos.
const MOCK_PRICES: Record<string, number> = { BNB: 500, USDT: 1, DUST: 0.01 };
vi.mock('../prices/binance', () => ({
  getHistoricalPriceEur: vi.fn((asset: string) => Promise.resolve(MOCK_PRICES[asset] ?? 100)),
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('./engine')['runFifoEngine'];
let getEventosAnio: typeof import('../fiscal/eventosAnio')['getEventosAnio'];
let walletId: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  ({ runFifoEngine } = await import('./engine'));
  ({ getEventosAnio } = await import('../fiscal/eventosAnio'));
  walletId = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

beforeEach(async () => {
  await db.query('DELETE FROM fifo_lot_consumptions');
  await db.query('DELETE FROM fifo_lots');
  await db.query('DELETE FROM fifo_shortfalls');
  await db.query('UPDATE transactions SET linked_tx_id = NULL');
  await db.query('DELETE FROM transactions');
});

interface TxDatos {
  operation_type: string; timestamp: string; asset: string; amount: number; amount_net?: number;
  cost_asset?: string | null; cost_amount?: number | null;
  fee_asset?: string | null; fee_amount?: number | null; linked_tx_id?: string | null;
}

async function tx(d: TxDatos): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount,
       fee_asset, fee_amount, wallet_id, linked_tx_id)
     VALUES ($1, $2::operation_type, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [id, d.operation_type, d.timestamp, d.asset, d.amount, d.amount_net ?? d.amount, d.cost_asset ?? null,
     d.cost_amount ?? null, d.fee_asset ?? null, d.fee_amount ?? null, walletId, d.linked_tx_id ?? null],
  );
  return id;
}

/** Consumos de un activo: [transmisión, coste, resultado]. */
async function consumos(asset: string): Promise<number[][]> {
  const r = await db.query(
    `SELECT c.proceeds_eur, c.cost_basis_consumed_eur, c.gain_loss_eur
     FROM fifo_lot_consumptions c JOIN fifo_lots l ON l.id = c.lot_id
     WHERE l.asset = $1 AND c.fiscal_event_type <> 'NONE' ORDER BY c.consumed_at`, [asset]);
  return r.rows.map((x: Record<string, string>) => [Number(x.proceeds_eur), Number(x.cost_basis_consumed_eur), Number(x.gain_loss_eur)]);
}

/** 100 DUST comprados por 1 € y 1 BNB por 400 €. */
async function saldoInicial(): Promise<void> {
  await tx({ operation_type: 'BUY', timestamp: '2024-01-01T00:00:00Z', asset: 'DUST', amount: 100, cost_asset: 'EUR', cost_amount: 1 });
  await tx({ operation_type: 'BUY', timestamp: '2024-01-01T00:00:00Z', asset: 'BNB', amount: 1, cost_asset: 'EUR', cost_amount: 400 });
}

/** Una operación posterior a la venta: el recálculo tiene que llegar hasta ella. */
async function operacionPosterior(): Promise<void> {
  await tx({ operation_type: 'BUY', timestamp: '2024-03-01T00:00:00Z', asset: 'XYZ', amount: 2, cost_asset: 'EUR', cost_amount: 50 });
}

async function loteXyz(): Promise<number> {
  return (await db.query(`SELECT COUNT(*)::int AS n FROM fifo_lots WHERE asset = 'XYZ'`)).rows[0].n;
}

type Evento = Awaited<ReturnType<typeof getEventosAnio>>['fiscalEvents'][number];

/** Eventos fiscales de DUST en 2024, comprobando que cada uno cuadra con su resultado. */
async function eventosDust(): Promise<Evento[]> {
  const dust = (await getEventosAnio(2024)).fiscalEvents.filter(e => e.activoTransmitido === 'DUST');
  for (const e of dust) {
    expect(e.valorTransmisionEur).toBeGreaterThanOrEqual(0);
    expect((e.valorTransmisionEur - e.gastosTransmisionEur) - (e.valorAdquisicionEur + e.gastosAdquisicionEur))
      .toBeCloseTo(e.gananciaPerdidaEur, 9);
  }
  return dust;
}

const suma = (xs: Evento[], f: (e: Evento) => number) => xs.reduce((s, e) => s + f(e), 0);

describe('comisión mayor que lo cobrado (#704)', () => {
  it('venta con comisión en BNB: transmisión 0, el exceso entra en la pérdida y el recálculo sigue', async () => {
    await saldoInicial();
    await tx({ operation_type: 'SELL', timestamp: '2024-02-01T00:00:00Z', asset: 'DUST', amount: 100,
      cost_asset: 'EUR', cost_amount: 0.5, fee_asset: 'BNB', fee_amount: 0.01 });
    await operacionPosterior();
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);

    // 0,5 € cobrados - 5 € de comisión: transmisión 0 y pérdida 0,5 - 5 - 1 = -5,5.
    const [[transmision, coste, resultado]] = await consumos('DUST');
    expect(transmision).toBe(0);
    expect(coste).toBeCloseTo(1, 9);
    expect(resultado).toBeCloseTo(-5.5, 9);
    // El BNB entregado sigue siendo su propia transmisión.
    expect(await consumos('BNB')).toEqual([[5, 4, 1]]);
    expect(r.comisionesMayores).toHaveLength(1);
    expect(r.comisionesMayores[0]).toMatchObject({ asset: 'DUST', fecha: '2024-02-01' });
    expect(r.comisionesMayores[0].excesoEur).toBeCloseTo(4.5, 9);
    expect(await loteXyz()).toBe(1);

    // Informe: transmisión bruta 0,5 €, toda la comisión como gasto y el resultado cuadra.
    const [e] = await eventosDust();
    expect(e.valorTransmisionEur).toBeCloseTo(0.5, 9);
    expect(e.gastosTransmisionEur).toBeCloseTo(5, 9);
    expect(e.gananciaPerdidaEur).toBeCloseTo(-5.5, 9);
  });

  it('el texto que llega al usuario lleva el activo, la fecha y el exceso, sin identificadores', async () => {
    await saldoInicial();
    await tx({ operation_type: 'SELL', timestamp: '2024-02-01T00:00:00Z', asset: 'DUST', amount: 100,
      cost_asset: 'EUR', cost_amount: 0.5, fee_asset: 'BNB', fee_amount: 0.01 });
    const r = await runFifoEngine();
    const texto = textoComisionMayor(r.comisionesMayores[0]);
    expect(texto).toBe('DUST, 1 feb 2024: la comisión supera lo cobrado en 4,50\u00a0€. La operación queda sin valor de transmisión y ese exceso aumenta su pérdida.');
  });

  it('venta sobre dos lotes: el exceso se reparte entre ellos y cada fila cuadra', async () => {
    await tx({ operation_type: 'BUY', timestamp: '2024-01-01T00:00:00Z', asset: 'DUST', amount: 50, cost_asset: 'EUR', cost_amount: 0.4 });
    await tx({ operation_type: 'BUY', timestamp: '2024-01-02T00:00:00Z', asset: 'DUST', amount: 50, cost_asset: 'EUR', cost_amount: 0.6 });
    await tx({ operation_type: 'BUY', timestamp: '2024-01-01T00:00:00Z', asset: 'BNB', amount: 1, cost_asset: 'EUR', cost_amount: 400 });
    await tx({ operation_type: 'SELL', timestamp: '2024-02-01T00:00:00Z', asset: 'DUST', amount: 100,
      cost_asset: 'EUR', cost_amount: 0.5, fee_asset: 'BNB', fee_amount: 0.01 });
    expect((await runFifoEngine()).errors).toEqual([]);

    const filas = await consumos('DUST');
    expect(filas).toHaveLength(2);
    expect(filas.map(f => f[0])).toEqual([0, 0]);
    // 4,5 € de exceso, mitad por lote: -0,4 - 2,25 y -0,6 - 2,25.
    expect(filas[0][2]).toBeCloseTo(-2.65, 9);
    expect(filas[1][2]).toBeCloseTo(-2.85, 9);

    const ev = await eventosDust();
    expect(ev).toHaveLength(2);
    expect(suma(ev, e => e.valorTransmisionEur)).toBeCloseTo(0.5, 9);
    expect(suma(ev, e => e.gastosTransmisionEur)).toBeCloseTo(5, 9);
    expect(suma(ev, e => e.gananciaPerdidaEur)).toBeCloseTo(-5.5, 9);
  });

  it('venta con comisión en el propio activo vendido', async () => {
    await saldoInicial();
    // 80 DUST de comisión a 0,01 €: 0,8 € frente a 0,5 € cobrados.
    await tx({ operation_type: 'SELL', timestamp: '2024-02-01T00:00:00Z', asset: 'DUST', amount: 100,
      cost_asset: 'EUR', cost_amount: 0.5, fee_asset: 'DUST', fee_amount: 80 });
    await operacionPosterior();
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);

    const [[transmision, , resultado]] = await consumos('DUST');
    expect(transmision).toBe(0);
    expect(resultado).toBeCloseTo(0.5 - 0.8 - 1, 9);
    expect(r.comisionesMayores[0].excesoEur).toBeCloseTo(0.3, 9);
    expect(await loteXyz()).toBe(1);

    const [e] = await eventosDust();
    expect(e.valorTransmisionEur).toBeCloseTo(0.5, 9);
    expect(e.gastosTransmisionEur).toBeCloseTo(0.8, 9);
  });

  it('venta con la comisión enlazada como FEE_EXCHANGE', async () => {
    await saldoInicial();
    const venta = await tx({ operation_type: 'SELL', timestamp: '2024-02-01T00:00:00Z', asset: 'DUST', amount: 100,
      cost_asset: 'EUR', cost_amount: 0.5 });
    await tx({ operation_type: 'FEE_EXCHANGE', timestamp: '2024-02-01T00:00:00Z', asset: 'BNB', amount: 0.01, linked_tx_id: venta });
    await operacionPosterior();
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);

    const [[transmision, , resultado]] = await consumos('DUST');
    expect(transmision).toBe(0);
    expect(resultado).toBeCloseTo(-5.5, 9);
    expect(r.comisionesMayores.map(c => c.txId)).toEqual([venta]);
    expect(await loteXyz()).toBe(1);

    const [e] = await eventosDust();
    expect(e.valorTransmisionEur).toBeCloseTo(0.5, 9);
    expect(e.gastosTransmisionEur).toBeCloseTo(5, 9);
  });

  it('venta registrada como compra de EUR con comisión en BNB', async () => {
    await saldoInicial();
    await tx({ operation_type: 'BUY', timestamp: '2024-02-01T00:00:00Z', asset: 'EUR', amount: 0.5,
      cost_asset: 'DUST', cost_amount: 100, fee_asset: 'BNB', fee_amount: 0.01 });
    await operacionPosterior();
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);

    const [[transmision, , resultado]] = await consumos('DUST');
    expect(transmision).toBe(0);
    expect(resultado).toBeCloseTo(-5.5, 9);
    expect(r.comisionesMayores).toHaveLength(1);
    expect(await loteXyz()).toBe(1);

    const [e] = await eventosDust();
    expect(e.valorTransmisionEur).toBeCloseTo(0.5, 9);
    expect(e.gastosTransmisionEur).toBeCloseTo(5, 9);
  });

  it('permuta con comisión en lo vendido: el lote recibido no tiene coste negativo', async () => {
    await saldoInicial();
    // Conversión de polvo a mal cambio: 100 DUST (1 €) por 0,5 USDT, con 80 DUST
    // (0,8 €) de comisión. Se valora por lo recibido, 0,5 €: exceso de 0,3 €.
    await tx({ operation_type: 'SELL', timestamp: '2024-02-01T00:00:00Z', asset: 'DUST', amount: 100,
      cost_asset: 'USDT', cost_amount: 0.5, fee_asset: 'DUST', fee_amount: 80 });
    await operacionPosterior();
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);

    const [[transmision, , resultado]] = await consumos('DUST');
    expect(transmision).toBe(0);
    expect(resultado).toBeCloseTo(0.5 - 0.8 - 1, 9);
    const usdt = (await db.query(`SELECT cost_basis_eur::float AS coste, price_per_unit_eur::float AS precio FROM fifo_lots WHERE asset = 'USDT'`)).rows;
    expect(usdt).toEqual([{ coste: 0, precio: 0 }]);
    expect(await loteXyz()).toBe(1);
  });

  it('un exceso menor de medio céntimo se acota igual, pero no se avisa', async () => {
    await saldoInicial();
    // 50,4 DUST de comisión: 0,504 € frente a 0,5 € cobrados.
    await tx({ operation_type: 'SELL', timestamp: '2024-02-01T00:00:00Z', asset: 'DUST', amount: 100,
      cost_asset: 'EUR', cost_amount: 0.5, fee_asset: 'DUST', fee_amount: 50.4 });
    const r = await runFifoEngine();
    expect(r.errors).toEqual([]);
    const [[transmision, , resultado]] = await consumos('DUST');
    expect(transmision).toBe(0);
    expect(resultado).toBeCloseTo(-1.004, 9);
    expect(r.comisionesMayores).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it('sin precio de la comisión en el informe, la transmisión no sale negativa', async () => {
    await saldoInicial();
    await tx({ operation_type: 'SELL', timestamp: '2024-02-01T00:00:00Z', asset: 'DUST', amount: 100,
      cost_asset: 'EUR', cost_amount: 0.5, fee_asset: 'BNB', fee_amount: 0.01 });
    expect((await runFifoEngine()).errors).toEqual([]);
    // El informe no encuentra el precio del BNB: gastos de transmisión 0.
    await db.query('DELETE FROM price_momento');
    vi.mocked(getHistoricalPriceEur).mockImplementation((asset: string) =>
      asset === 'BNB' ? Promise.reject(new Error('sin precio')) : Promise.resolve(MOCK_PRICES[asset] ?? 100));
    try {
      const [e] = (await getEventosAnio(2024)).fiscalEvents.filter(x => x.activoTransmitido === 'DUST');
      expect(e.gastosTransmisionEur).toBe(0);
      expect(e.valorTransmisionEur).toBe(0);
    } finally {
      vi.mocked(getHistoricalPriceEur).mockImplementation((asset: string) => Promise.resolve(MOCK_PRICES[asset] ?? 100));
    }
  });

  it('ningún consumo guarda una transmisión negativa', async () => {
    await saldoInicial();
    await tx({ operation_type: 'SELL', timestamp: '2024-02-01T00:00:00Z', asset: 'DUST', amount: 100,
      cost_asset: 'EUR', cost_amount: 0.5, fee_asset: 'BNB', fee_amount: 0.01 });
    expect((await runFifoEngine()).errors).toEqual([]);
    const n = (await db.query(`SELECT COUNT(*)::int AS n FROM fifo_lot_consumptions WHERE proceeds_eur < 0`)).rows[0].n;
    expect(n).toBe(0);
  });
});
