import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { avisoSinPrecio, leerAvisoSinPrecio, textoSinPrecio } from './sinPrecio';
import { agruparAvisosFifo } from '../csv/resumenImportacion';

// Precio no disponible (#706): con el proveedor de precios caído, el motor no
// se detiene, pero cada operación valorada sin precio queda en `warnings`, en
// `operacionesSinPrecio` y en fifo_sin_precio. Precios simulados: con
// `hayPrecio` en false ninguna fuente responde (null). Datos sintéticos.
const estado = vi.hoisted(() => ({ hayPrecio: true, sinPrecio: new Set<string>() }));
vi.mock('../prices/binance', () => ({
  getHistoricalPriceEur: vi.fn((asset: string) => Promise.resolve(
    asset === 'EUR' ? 1 : estado.hayPrecio && !estado.sinPrecio.has(asset) ? 100 : null)),
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('./engine')['runFifoEngine'];
let walletId: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  ({ runFifoEngine } = await import('./engine'));
  walletId = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

beforeEach(async () => {
  estado.hayPrecio = true;
  estado.sinPrecio.clear();
  await db.query('DELETE FROM fifo_lot_consumptions');
  await db.query('DELETE FROM fifo_lots');
  await db.query('DELETE FROM fifo_shortfalls');
  await db.query('DELETE FROM fifo_sin_precio');
  await db.query('UPDATE transactions SET linked_tx_id = NULL');
  await db.query('DELETE FROM transactions');
});

async function tx(d: {
  operation_type: string; timestamp: string; asset: string; amount: number;
  cost_asset?: string | null; cost_amount?: number | null; fee_asset?: string | null; fee_amount?: number | null;
  linked_tx_id?: string | null;
}): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, fee_asset, fee_amount, wallet_id, linked_tx_id)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8, $9, $10, $11)`,
    [id, d.operation_type, d.timestamp, d.asset, d.amount, d.cost_asset ?? null, d.cost_amount ?? null,
     d.fee_asset ?? null, d.fee_amount ?? null, walletId, d.linked_tx_id ?? null],
  );
  return id;
}

const guardadas = async () => (await db.query(
  `SELECT transaction_id, asset FROM fifo_sin_precio ORDER BY asset`)).rows as { transaction_id: string; asset: string }[];

/** Compra pagada en EUR (no necesita precio), una recompensa y una venta sin contrapartida. */
async function historial(): Promise<{ recompensa: string; venta: string }> {
  await tx({ operation_type: 'BUY', timestamp: '2024-01-10T10:00:00Z', asset: 'AAA', amount: 10, cost_asset: 'EUR', cost_amount: 500 });
  const recompensa = await tx({ operation_type: 'STAKING_REWARD', timestamp: '2024-02-01T10:00:00Z', asset: 'BBB', amount: 2 });
  const venta = await tx({ operation_type: 'GIFT_SENT', timestamp: '2024-03-01T10:00:00Z', asset: 'AAA', amount: 4 });
  return { recompensa, venta };
}

describe('motor FIFO con precios no disponibles (#706)', () => {
  it('lista cada operación valorada sin precio en warnings y la guarda, sin detener el recálculo', async () => {
    const { recompensa, venta } = await historial();
    estado.hayPrecio = false;

    const r = await runFifoEngine();

    expect(r.errors).toEqual([]);
    expect(r.operacionesSinPrecio).toEqual([
      { txId: recompensa, asset: 'BBB', fecha: '2024-02-01' },
      { txId: venta, asset: 'AAA', fecha: '2024-03-01' },
    ]);
    expect(r.warnings).toEqual(r.operacionesSinPrecio.map(avisoSinPrecio));
    expect(await guardadas()).toEqual([
      { transaction_id: venta, asset: 'AAA' },
      { transaction_id: recompensa, asset: 'BBB' },
    ]);
    // Sigue sin bloquear: la venta se calcula (a 0) y la recompensa abre su lote a coste 0.
    expect(r.lotsCreated).toBe(2);
  });

  it('con todos los precios disponibles no hay ningún aviso', async () => {
    await historial();
    const r = await runFifoEngine();
    expect(r.operacionesSinPrecio).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(await guardadas()).toEqual([]);
  });

  it('el siguiente recálculo con precio borra las marcas anteriores', async () => {
    await historial();
    estado.hayPrecio = false;
    await runFifoEngine();
    expect((await guardadas()).length).toBe(2);
    estado.hayPrecio = true;
    await runFifoEngine();
    expect(await guardadas()).toEqual([]);
  });

  it('una permuta con un solo lado sin precio se valora por el otro y no avisa', async () => {
    await tx({ operation_type: 'BUY', timestamp: '2024-01-10T10:00:00Z', asset: 'AAA', amount: 10, cost_asset: 'EUR', cost_amount: 500 });
    await tx({ operation_type: 'BUY', timestamp: '2024-02-10T10:00:00Z', asset: 'NUEVO', amount: 50, cost_asset: 'AAA', cost_amount: 5 });
    estado.sinPrecio.add('NUEVO');
    const r = await runFifoEngine();
    expect(r.operacionesSinPrecio).toEqual([]);
    const lote = await db.query(`SELECT cost_basis_eur FROM fifo_lots WHERE asset = 'NUEVO'`);
    expect(Number(lote.rows[0].cost_basis_eur)).toBe(500); // 5 AAA a 100 €
  });

  it('una permuta sin precio en ninguno de los dos lados se anota por los dos activos', async () => {
    await tx({ operation_type: 'BUY', timestamp: '2024-01-10T10:00:00Z', asset: 'AAA', amount: 10, cost_asset: 'EUR', cost_amount: 500 });
    const permuta = await tx({ operation_type: 'BUY', timestamp: '2024-02-10T10:00:00Z', asset: 'NUEVO', amount: 50, cost_asset: 'AAA', cost_amount: 5 });
    estado.hayPrecio = false;
    const r = await runFifoEngine();
    expect(r.operacionesSinPrecio.map(o => [o.txId, o.asset])).toEqual([[permuta, 'AAA'], [permuta, 'NUEVO']]);
  });

  it('la comisión en un tercer activo sin precio también se anota', async () => {
    await tx({ operation_type: 'BUY', timestamp: '2024-01-10T10:00:00Z', asset: 'BNB', amount: 1, cost_asset: 'EUR', cost_amount: 300 });
    const compra = await tx({ operation_type: 'BUY', timestamp: '2024-02-10T10:00:00Z', asset: 'AAA', amount: 1, cost_asset: 'EUR', cost_amount: 100, fee_asset: 'BNB', fee_amount: 0.01 });
    estado.sinPrecio.add('BNB');
    const r = await runFifoEngine();
    expect(r.operacionesSinPrecio).toEqual([{ txId: compra, asset: 'BNB', fecha: '2024-02-10' }]);
  });
});

describe('cada camino del motor sin precio (#706)', () => {
  it('compra sin contrapartida ni precio: lote a coste 0 y anotada', async () => {
    const compra = await tx({ operation_type: 'BUY', timestamp: '2024-02-10T10:00:00Z', asset: 'AAA', amount: 3 });
    estado.hayPrecio = false;
    const r = await runFifoEngine();
    expect(r.operacionesSinPrecio).toEqual([{ txId: compra, asset: 'AAA', fecha: '2024-02-10' }]);
    expect(Number((await db.query(`SELECT cost_basis_eur FROM fifo_lots WHERE asset = 'AAA'`)).rows[0].cost_basis_eur)).toBe(0);
  });

  it('lote sintético sin precio: a coste 0 y anotado por el activo entregado', async () => {
    // Se paga con AAA sin compras previas: lote sintético de AAA. NUEVO sí tiene precio y valora la permuta.
    const permuta = await tx({ operation_type: 'BUY', timestamp: '2024-02-10T10:00:00Z', asset: 'NUEVO', amount: 50, cost_asset: 'AAA', cost_amount: 5 });
    estado.sinPrecio.add('AAA');
    const r = await runFifoEngine();
    expect(r.operacionesSinPrecio).toEqual([{ txId: permuta, asset: 'AAA', fecha: '2024-02-10' }]);
    const sintetico = await db.query(`SELECT cost_basis_eur FROM fifo_lots WHERE asset = 'AAA'`);
    expect(Number(sintetico.rows[0].cost_basis_eur)).toBe(0);
  });

  it('comisión enlazada sin precio: la orden queda anotada por el activo de la comisión', async () => {
    await tx({ operation_type: 'BUY', timestamp: '2024-01-10T10:00:00Z', asset: 'BNB', amount: 1, cost_asset: 'EUR', cost_amount: 300 });
    const orden = await tx({ operation_type: 'BUY', timestamp: '2024-02-10T10:00:00Z', asset: 'AAA', amount: 1, cost_asset: 'EUR', cost_amount: 100 });
    const comision = await tx({ operation_type: 'FEE_EXCHANGE', timestamp: '2024-02-10T10:00:00Z', asset: 'BNB', amount: 0.01, linked_tx_id: orden });
    estado.sinPrecio.add('BNB');
    const r = await runFifoEngine();
    expect(r.operacionesSinPrecio.map(o => [o.txId, o.asset]).sort()).toEqual([[comision, 'BNB'], [orden, 'BNB']].sort());
  });

  it('un activo con un símbolo largo (hasta 100 caracteres, como la API) no rompe el recálculo', async () => {
    const largo = 'L'.repeat(100);
    const recompensa = await tx({ operation_type: 'STAKING_REWARD', timestamp: '2024-02-01T10:00:00Z', asset: largo, amount: 1 });
    estado.hayPrecio = false;
    const r = await runFifoEngine();
    expect(r.operacionesSinPrecio).toEqual([{ txId: recompensa, asset: largo, fecha: '2024-02-01' }]);
    expect(await guardadas()).toEqual([{ transaction_id: recompensa, asset: largo }]);
  });

  it('el día del aviso es el de la zona de la app, como en Fiscal', async () => {
    // 23:30 UTC del 29 de febrero es ya 1 de marzo en Madrid.
    await tx({ operation_type: 'BUY', timestamp: '2024-01-10T10:00:00Z', asset: 'AAA', amount: 10, cost_asset: 'EUR', cost_amount: 500 });
    await tx({ operation_type: 'GIFT_SENT', timestamp: '2024-02-29T23:30:00Z', asset: 'AAA', amount: 1 });
    estado.hayPrecio = false;
    const r = await runFifoEngine();
    expect(r.operacionesSinPrecio.map(o => o.fecha)).toEqual(['2024-03-01']);
    expect(r.warnings[0]).toContain('2024-03-01');
  });

  it('sin precio no se marca cómo se valoró la transmisión', async () => {
    await historial();
    estado.hayPrecio = false;
    await runFifoEngine();
    const marcas = await db.query(
      `SELECT c.valoracion FROM fifo_lot_consumptions c JOIN fifo_lots l ON l.id = c.lot_id
       WHERE l.asset = 'AAA' AND c.fiscal_event_type <> 'NONE'`);
    expect(marcas.rows.map((x: { valoracion: string | null }) => x.valoracion)).toEqual([null]);
  });
});

describe('textos del aviso de precio no disponible (#706)', () => {
  const o = { txId: '00000000-0000-4000-8000-000000000001', asset: 'BBB', fecha: '2024-02-01' };

  it('el aviso del motor se lee de vuelta sin el id', () => {
    expect(leerAvisoSinPrecio(avisoSinPrecio(o))).toEqual({ asset: 'BBB', fecha: '2024-02-01' });
    expect(leerAvisoSinPrecio('Sin lotes abiertos para AAA')).toBeNull();
  });

  it('el texto para quien usa la app no lleva identificadores internos', () => {
    const t = textoSinPrecio(o);
    expect(t).toBe('BBB, 1 feb 2024: no hay precio de mercado y se ha valorado a 0 €. Vuelve a calcular cuando haya conexión o indica el precio en la operación.');
    expect(t).not.toContain(o.txId);
  });

  it('el resumen de importación agrupa por activo con el número de operaciones', () => {
    const avisos = agruparAvisosFifo([], [avisoSinPrecio(o), avisoSinPrecio({ ...o, txId: 'x', fecha: '2024-03-01' })]);
    expect(avisos).toEqual([{
      tipo: 'sin_precio', activo: 'BBB', veces: 2,
      mensaje: 'BBB: 2 operaciones valoradas a 0 € porque no había precio de mercado. Vuelve a calcular cuando haya conexión o indica el precio en la operación.',
    }]);
  });
});
