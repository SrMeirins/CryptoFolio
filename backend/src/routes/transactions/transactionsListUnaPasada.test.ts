import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import type { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { listadoReferencia } from '../../test/historialReferencia';
import { vaciarCacheEmparejados } from '../../modules/fifo/depositosEmparejados';
import { historyRowsSql } from '../../modules/history/historyQuery';
import { historyQuerySchema } from '../../modules/history/listFilters';

// #738 (RENDIMIENTO-02): el listado saca filas y totales de una sola valoración,
// con los cruces acotados y los emparejamientos en caché. Datos sintéticos.
// Referencia: el listado de antes (test/historialReferencia.ts).
let testDb: TestDatabase;
let pool: Pool;
let app: express.Express;
let wA = '';
let wB = '';

const BASE = new Date('2026-06-10T12:00:00Z').getTime();
const at = (min: number) => new Date(BASE + min * 60_000).toISOString();
const DAY = (min: number) => at(min).slice(0, 10);

type Campos = Record<string, unknown>;
async function tx(f: Campos): Promise<string> {
  const cols = Object.keys(f);
  const r = await pool.query(
    `INSERT INTO transactions (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(f));
  return r.rows[0].id;
}
async function lote(openTx: string, asset: string, wallet: string, ppu: number, qty: number, fee = 0): Promise<string> {
  return (await pool.query(
    `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, fee_eur, open_transaction_id, opened_at, wallet_id)
     VALUES ($1, $2, $2, $3, $4, $5, $6, NOW(), $7) RETURNING id`, [asset, qty, ppu * qty, ppu, fee, openTx, wallet])).rows[0].id;
}
async function consumo(loteId: string, txId: string, qty: number, proceeds: number, ev = 'GAIN') {
  await pool.query(
    `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
     VALUES ($1, $2, $3, 0, $4::numeric, $4::numeric, $5, NOW())`, [loteId, txId, qty, proceeds, ev]);
}

// Campos del listado que dependen de la valoración, la agrupación y los traspasos.
const CAMPOS = ['id', 'value_eur', 'value_source', 'fee_value_eur', 'fee_value_source', 'traspaso_salida_id',
  'traspaso_llegada_id', 'comision_implicita', 'grouped_fees', 'usd_per_eur'] as const;
const proyectar = (r: Record<string, unknown>) => Object.fromEntries(CAMPOS.map(c => [c, r[c] ?? null]));

describe('listado del Historial en una pasada (#738)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = (await import('../../db/client')).pool;
    wA = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Exchange 738', 'exchange') RETURNING id`)).rows[0].id;
    wB = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Fría 738', 'hardware') RETURNING id`)).rows[0].id;

    // Compras con lote, comisiones agrupadas (mismo instante y wallet), ventas con consumo,
    // depósitos sin lote, un traspaso emparejado y operaciones sin ningún precio.
    const activos = ['BTC', 'ETH', 'SOL'];
    for (let i = 0; i < 24; i++) {
      const asset = activos[i % 3];
      const t = at(i * 90);
      const compra = await tx({ wallet_id: wA, operation_type: 'BUY', timestamp: t, asset, amount: 2, amount_net: 2, cost_asset: 'EUR', cost_amount: 100 + i, fee_asset: i % 4 === 0 ? 'BNB' : 'EUR', fee_amount: 0.5, account: i % 2 ? 'Spot' : 'Futuros' });
      const l = await lote(compra, asset, wA, 50 + i / 2, 2, 0.5);
      await tx({ wallet_id: wA, operation_type: 'FEE_EXCHANGE', timestamp: t, asset: 'BNB', amount: 0.01, amount_net: 0.01, fee_asset: 'BNB', fee_amount: 0.01 });
      if (i % 3 === 0) {
        const venta = await tx({ wallet_id: wA, operation_type: 'SELL', timestamp: at(i * 90 + 30), asset, amount: 1, amount_net: 1, cost_asset: 'USDT', cost_amount: 70 + i, fee_asset: 'USDT', fee_amount: 0.1 });
        await consumo(l, venta, 1, 60 + i);
      }
    }
    for (let i = 0; i < 6; i++) {
      await tx({ wallet_id: wA, operation_type: 'DEPOSIT_FIAT', timestamp: at(i * 700), asset: 'EUR', amount: 50 + i, amount_net: 50 + i });
      await tx({ wallet_id: wA, operation_type: 'DEPOSIT_CRYPTO', timestamp: at(i * 700 + 5), asset: 'ADA', amount: 100 + i, amount_net: 100 + i });
      await tx({ wallet_id: wA, operation_type: 'TRANSFER_INTERNAL', timestamp: at(i * 700 + 9), asset: 'DOGE', amount: 5, amount_net: 5, destination_wallet_id: wB });
    }
    // Traspaso emparejado: salida de A hacia B y su llegada.
    await tx({ wallet_id: wA, operation_type: 'WITHDRAW', timestamp: at(3000), asset: 'ETH', amount: 1, amount_net: 1, destination_wallet_id: wB, fee_asset: 'ETH', fee_amount: 0.001 });
    await tx({ wallet_id: wB, operation_type: 'DEPOSIT_CRYPTO', timestamp: at(3010), asset: 'ETH', amount: 1, amount_net: 1 });
    await tx({ wallet_id: wA, operation_type: 'WITHDRAW_FIAT', timestamp: at(3100), asset: 'EUR', amount: 20, amount_net: 20 });

    // Precios: cierres diarios para unos días y price_cache para otros.
    for (let i = 0; i < 40; i += 2) {
      for (const a of ['BTC', 'ETH', 'USDT', 'BNB']) {
        await pool.query(`INSERT INTO price_close_daily (asset, timezone, close_date, price_eur, source) VALUES ($1, 'Europe/Madrid', $2, $3, 'okx_1d') ON CONFLICT DO NOTHING`, [a, DAY(i * 90), a === 'USDT' ? 0.9 : 100 + i]);
      }
    }
    for (let i = 1; i < 40; i += 3) {
      for (const a of ['SOL', 'USDT', 'ADA', 'ETH']) {
        await pool.query(`INSERT INTO price_cache (asset, price_eur, source, price_date) VALUES ($1, $2, 'binance', $3) ON CONFLICT DO NOTHING`, [a, a === 'USDT' ? 0.8 : 10 + i, DAY(i * 90)]);
      }
    }
    const { default: router } = await import('./index');
    app = express();
    app.use('/api/transactions', router);
  });

  afterAll(async () => { if (testDb) await testDb.teardown(); });

  const CONSULTAS: Record<string, string>[] = [
    {},
    { limit: '10', offset: '10' },
    { sort: 'valor', dir: 'desc', limit: '15' },
    { sort: 'valor', dir: 'asc', limit: '15', offset: '5' },
    { sort: 'activo', dir: 'asc', limit: '20' },
    { sort: 'tipo', dir: 'desc', limit: '20' },
    { asset: 'ETH,BTC', limit: '30' },
    { type: 'BUY,SELL', currency: 'USD', limit: '30' },
    { type: 'FEE_EXCHANGE' },
    { group_fees: 'false', limit: '100' },
    { value_min: '60', value_max: '120', sort: 'valor' },
    { value_min: '50', currency: 'USD', sort: 'valor', dir: 'asc' },
    { wallet_id: 'A', limit: '25' },
    { account: 'Spot' },
    { date_from: '2026-06-11', date_to: '2026-06-12', limit: '100' },
    { search: 'eth', limit: '100' },
    { offset: '400' },
    { asset: 'NOEXISTE' },
  ];

  it.each(CONSULTAS.map(q => [JSON.stringify(q), q]))('mismas filas y totales que antes: %s', async (_nombre, q) => {
    const consulta = { ...q };
    if (consulta.wallet_id === 'A') consulta.wallet_id = wA;
    const esperado = await listadoReferencia(pool, consulta, 'Europe/Madrid');
    const res = await request(app).get('/api/transactions').query(consulta);
    expect(res.status).toBe(200);
    expect(res.body.transactions.map(proyectar)).toEqual(esperado.filas.map(proyectar));
    expect(res.body.total).toBe(esperado.total);
    // Las sumas pueden acumular en otro orden: igualdad salvo el último decimal.
    const { EUR, USD } = res.body.flows;
    expect(EUR.entradas).toBeCloseTo(esperado.flows.EUR.entradas, 9);
    expect(EUR.salidas).toBeCloseTo(esperado.flows.EUR.salidas, 9);
    expect(USD === null).toBe(esperado.flows.USD === null);
    if (USD && esperado.flows.USD) {
      expect(USD.entradas).toBeCloseTo(esperado.flows.USD.entradas, 9);
      expect(USD.salidas).toBeCloseTo(esperado.flows.USD.salidas, 9);
    }
    // Las columnas de totales no se filtran a la respuesta.
    for (const t of res.body.transactions) expect(Object.keys(t)).not.toContain('in_eur');
  });

  it('la cartera de prueba cubre las vías de valoración y de agrupación que se comparan', async () => {
    const res = await request(app).get('/api/transactions?limit=100');
    const fuentes = new Set(res.body.transactions.map((t: { value_source: string }) => t.value_source));
    expect([...fuentes]).toEqual(expect.arrayContaining(['coste', 'fifo', 'estimado', 'sin_precio']));
    expect(res.body.transactions.some((t: { grouped_fees: unknown[] }) => t.grouped_fees.length > 0)).toBe(true);
    expect(res.body.transactions.some((t: { traspaso_llegada_id: string | null }) => t.traspaso_llegada_id)).toBe(true);
  });

  describe('caché de emparejamientos', () => {
    const lecturas = (spy: ReturnType<typeof vi.spyOn>) =>
      spy.mock.calls.filter((c: unknown[]) => String(c[0]).includes(`operation_type IN ('WITHDRAW', 'TRANSFER_INTERNAL', 'DEPOSIT_CRYPTO')`)).length;
    const llegadaDe = async (id: string) =>
      (await request(app).get('/api/transactions?limit=200&group_fees=false')).body.transactions
        .find((t: { id: string }) => t.id === id) as { traspaso_salida_id: string | null; traspaso_llegada_id: string | null };

    it('sin escrituras entre medias no vuelve a leer ni emparejar los traspasos', async () => {
      vaciarCacheEmparejados();
      const spy = vi.spyOn(pool, 'query');
      await request(app).get('/api/transactions');
      const primera = lecturas(spy);
      await request(app).get('/api/transactions?offset=50');
      await request(app).get('/api/transactions?sort=valor');
      expect(primera).toBe(1);
      expect(lecturas(spy)).toBe(1);
      spy.mockRestore();
    });

    it('se invalida tras alta, edición y borrado de una operación', async () => {
      const salida = await tx({ wallet_id: wA, operation_type: 'WITHDRAW', timestamp: at(5000), asset: 'SOL', amount: 3, amount_net: 3, destination_wallet_id: wB });
      const deposito = await tx({ wallet_id: wB, operation_type: 'DEPOSIT_CRYPTO', timestamp: at(5010), asset: 'SOL', amount: 2, amount_net: 2 });
      // Alta: el depósito no encaja (cantidad distinta) y la caché lo sabe.
      expect((await llegadaDe(deposito)).traspaso_salida_id).toBeNull();
      // Edición: ahora encaja con la salida.
      await pool.query(`UPDATE transactions SET amount = 2, amount_net = 2 WHERE id = $1`, [salida]);
      expect((await llegadaDe(deposito)).traspaso_salida_id).toBe(salida);
      expect((await llegadaDe(salida)).traspaso_llegada_id).toBe(deposito);
      // Alta de otra operación (cualquiera) también invalida: aparece una segunda salida más cercana.
      const salida2 = await tx({ wallet_id: wA, operation_type: 'WITHDRAW', timestamp: at(5009), asset: 'SOL', amount: 2, amount_net: 2, destination_wallet_id: wB });
      expect((await llegadaDe(deposito)).traspaso_salida_id).toBe(salida2);
      // Borrado: sin la salida cercana, vuelve a la primera.
      await pool.query(`DELETE FROM transactions WHERE id = $1`, [salida2]);
      expect((await llegadaDe(deposito)).traspaso_salida_id).toBe(salida);
      await pool.query(`DELETE FROM transactions WHERE id = $1`, [salida]);
      expect((await llegadaDe(deposito)).traspaso_salida_id).toBeNull();
    });

    it('un TRUNCATE o un borrado masivo también cambian la versión', async () => {
      const version = async () => (await pool.query(`SELECT version FROM versiones_datos WHERE nombre = 'transacciones'`)).rows[0].version;
      const v0 = await version();
      await pool.query(`UPDATE transactions SET notes = notes WHERE false`);
      expect(await version()).not.toBe(v0); // la sentencia sin filas también marca: es conservador
      const v1 = await version();
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        await cliente.query('DELETE FROM transactions WHERE false');
        await cliente.query('ROLLBACK');
      } finally { cliente.release(); }
      expect(await version()).toBe(v1); // una escritura revertida no la cambia
    });
  });

  describe('coste que no crece con el historial', () => {
    // Recorre el plan sumando las filas leídas de cada tabla (filas por bucle × bucles).
    type Nodo = { 'Node Type': string; 'Relation Name'?: string; 'Actual Rows': number; 'Actual Loops': number; Plans?: Nodo[] };
    const leidas = (n: Nodo, acc: Record<string, number> = {}): Record<string, number> => {
      if (n['Relation Name']) acc[n['Relation Name']] = (acc[n['Relation Name']] ?? 0) + n['Actual Rows'] * n['Actual Loops'];
      for (const h of n.Plans ?? []) leidas(h, acc);
      return acc;
    };
    const plan = async (q: Record<string, string>) => {
      const f = historyQuerySchema.parse(q);
      const { sql, params } = historyRowsSql(f, 'Europe/Madrid', { limit: f.limit, offset: f.offset }, true, undefined, '{}', true);
      const r = await pool.query(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, params);
      const raiz = r.rows[0]['QUERY PLAN'][0].Plan as Nodo;
      // Los CTE aparecen como subplanes (InitPlan) fuera de Plans: se recorren también.
      return leidas(raiz);
    };

    beforeAll(async () => {
      // Historial antiguo grande y precios de muchos años, que una página reciente no debe tocar.
      await pool.query(
        `INSERT INTO transactions (wallet_id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount)
         SELECT $1, 'BUY', '2015-01-01T00:00:00Z'::timestamptz + (g || ' hours')::interval, 'BTC', 1, 1, 'EUR', 100
         FROM generate_series(1, 6000) g`, [wA]);
      await pool.query(
        `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, fee_eur, open_transaction_id, opened_at, wallet_id)
         SELECT asset, 1, 1, 100, 100, 0, id, timestamp, wallet_id FROM transactions WHERE timestamp < '2020-01-01'`);
      await pool.query(
        `INSERT INTO price_close_daily (asset, timezone, close_date, price_eur, source)
         SELECT a, 'Europe/Madrid', DATE '2000-01-01' + g, 100, 'okx_1d' FROM generate_series(0, 7000) g, unnest(ARRAY['BTC','ETH','SOL','BNB','USDT']) a
         ON CONFLICT DO NOTHING`);
      await pool.query(
        `INSERT INTO price_cache (asset, price_eur, source, price_date)
         SELECT a, 100, 'binance', DATE '2000-01-01' + g FROM generate_series(0, 7000) g, unnest(ARRAY['BTC','ETH','SOL','BNB','USDT','ADA']) a
         ON CONFLICT DO NOTHING`);
      await pool.query('ANALYZE');
    });

    it('una página de los últimos días no lee todo fifo_lots ni las tablas de precios', async () => {
      const lecturas = await plan({ date_from: '2026-06-10', date_to: '2026-06-14', limit: '50' });
      const tablas = await pool.query(`SELECT (SELECT count(*) FROM fifo_lots)::int AS lotes, (SELECT count(*) FROM price_close_daily)::int AS cierres, (SELECT count(*) FROM price_cache)::int AS cache`);
      expect(tablas.rows[0].lotes).toBeGreaterThan(5000);
      expect(tablas.rows[0].cierres).toBeGreaterThan(30000);
      // Cotas holgadas frente a los miles de filas de cada tabla.
      expect(lecturas['fifo_lots'] ?? 0).toBeLessThan(300);
      expect(lecturas['price_close_daily'] ?? 0).toBeLessThan(300);
      expect(lecturas['price_cache'] ?? 0).toBeLessThan(500);
    });
  });
});
