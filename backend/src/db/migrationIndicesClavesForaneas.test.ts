import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import { Client, Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';
import {
  SQL_BORRAR_CONSUMOS_IMPORTACION, SQL_BORRAR_LOTES_IMPORTACION, SQL_BORRAR_OPERACIONES_IMPORTACION,
} from '../routes/imports/borradoImportacionSql';
import { SQL_LOTES_POR_DEFICIT } from '../modules/pnl/capitalFlowsSql';

// Migración 041 (#736, RENDIMIENTO-06): índices de fifo_lots.open_transaction_id
// y transactions.linked_tx_id. Solo índices, no cambia datos. Volumen
// sintético suficiente para que el planificador elija por coste, sin forzarlo.
const up = readFileSync(path.join(__dirname, 'migrations/041_indices_claves_foraneas.sql'), 'utf8');
const down = readFileSync(path.join(__dirname, 'migrations/down/041_indices_claves_foraneas.sql'), 'utf8');

const INDICES = ['idx_fifo_lots_open_tx', 'idx_transactions_linked'];
const TOTAL = 50000;   // operaciones con un lote cada una, como en la auditoría
const IMPORTADAS = 200; // las de la importación que se deshace

let testDb: TestDatabase;
let pool: Pool;
let importId: string;
let idsImportadas: string[];

const indices = async () => (await pool.query(
  `SELECT indexname FROM pg_indexes WHERE indexname = ANY($1) ORDER BY indexname`, [INDICES],
)).rows.map((r: { indexname: string }) => r.indexname);

const recuento = async () => (await pool.query(
  `SELECT (SELECT count(*) FROM transactions)::int AS t, (SELECT count(*) FROM fifo_lots)::int AS l,
          (SELECT count(*) FROM transactions WHERE linked_tx_id IS NOT NULL)::int AS e`,
)).rows[0];

const plan = async (sql: string, params: unknown[]) => (await pool.query(`EXPLAIN ${sql}`, params)).rows
  .map((r: { 'QUERY PLAN': string }) => r['QUERY PLAN']).join('\n');

// Deshace la importación como importsCrud.ts y cuenta, dentro de la misma
// transacción, los recorridos secuenciales de fifo_lots y transactions. Las
// comprobaciones de las claves foráneas al borrar cuentan aquí aunque EXPLAIN
// no las muestre. Se revierte: los datos quedan igual para el siguiente test.
// Conexión nueva y no del pool: pg_stat_xact_* suma también los contadores aún
// no volcados de consultas anteriores de la misma sesión.
// Depende de track_counts (activo por defecto en Postgres) y del ANALYZE tras
// cargar los datos y tras crear o quitar los índices: sin estadísticas, el
// planificador no sabe que fifo_lots es grande y el recuento no discrimina.
// Se mantiene porque es la única forma de ver las comprobaciones de claves
// foráneas, que son la causa del coste cuadrático.
const recorridosAlDeshacer = async () => {
  const client = new Client({ connectionString: testDb.connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(SQL_BORRAR_CONSUMOS_IMPORTACION, [idsImportadas]);
    await client.query(SQL_BORRAR_LOTES_IMPORTACION, [idsImportadas]);
    await client.query(SQL_BORRAR_OPERACIONES_IMPORTACION, [importId]);
    const r = await client.query(
      `SELECT relname, seq_scan::int AS n FROM pg_stat_xact_user_tables
       WHERE relname IN ('fifo_lots', 'transactions') ORDER BY relname`);
    return Object.fromEntries(r.rows.map((f: { relname: string; n: number }) => [f.relname, f.n]));
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
};

describe('migración 041_indices_claves_foraneas', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
    const wallet = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
    importId = (await pool.query(
      `INSERT INTO csv_imports (filename, file_hash) VALUES ('sintetico.csv', 'hash-736') RETURNING id`,
    )).rows[0].id;
    // Las primeras IMPORTADAS operaciones son de la importación; el resto, manuales.
    await pool.query(
      `INSERT INTO transactions (import_id, operation_type, timestamp, asset, amount, amount_net, wallet_id)
       SELECT CASE WHEN g <= $3 THEN $1::uuid END, 'BUY_CRYPTO',
              TIMESTAMPTZ '2024-01-01' + g * INTERVAL '1 minute', 'SYN', 1, 1, $2
       FROM generate_series(1, $4) g`,
      [importId, wallet, IMPORTADAS, TOTAL],
    );
    await pool.query(
      `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur,
                              price_per_unit_eur, fee_eur, open_transaction_id, opened_at, wallet_id)
       SELECT asset, 1, 1, 10, 10, 0, id, timestamp, wallet_id FROM transactions`,
    );
    // Comisiones enlazadas a una de cada diez operaciones manuales.
    await pool.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, linked_tx_id)
       SELECT 'FEE_EXCHANGE', timestamp, 'BNB', 0.01, 0.01, wallet_id, id
       FROM transactions WHERE import_id IS NULL AND operation_type = 'BUY_CRYPTO'
         AND extract(epoch FROM timestamp)::bigint % 600 = 0`,
    );
    idsImportadas = (await pool.query(
      'SELECT id FROM transactions WHERE import_id = $1', [importId])).rows.map((r: { id: string }) => r.id);
    await pool.query('ANALYZE transactions, fifo_lots');
  }, 60000);

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('schema.sql trae los dos índices para las instalaciones nuevas', async () => {
    expect(await indices()).toEqual(INDICES);
  });

  it('sin los índices, deshacer una importación recorre las dos tablas', async () => {
    await pool.query(down);
    await pool.query('ANALYZE transactions, fifo_lots');
    expect(await indices()).toEqual([]);
    const n = await recorridosAlDeshacer();
    expect(n.fifo_lots).toBeGreaterThan(0);
    expect(n.transactions).toBeGreaterThan(0);
  }, 30000); // sin índices el borrado tarda más de un segundo en reposo

  it('crea los índices, es idempotente y no cambia los datos', async () => {
    const antes = await recuento();
    expect(antes.e).toBeGreaterThan(0);
    await pool.query(up);
    await pool.query(up);
    await pool.query('ANALYZE transactions, fifo_lots');
    expect(await indices()).toEqual(INDICES);
    expect(await recuento()).toEqual(antes);
  });

  it('con los índices, deshacer una importación no recorre fifo_lots ni transactions', async () => {
    expect(await recorridosAlDeshacer()).toEqual({ fifo_lots: 0, transactions: 0 });
  });

  it('el borrado de lotes de la importación y capitalFlows usan idx_fifo_lots_open_tx', async () => {
    // importsCrud.ts: lotes de las operaciones de la importación.
    expect(await plan(SQL_BORRAR_LOTES_IMPORTACION, [idsImportadas])).toContain('idx_fifo_lots_open_tx');
    expect(await plan(SQL_BORRAR_CONSUMOS_IMPORTACION, [idsImportadas])).toContain('idx_fifo_lots_open_tx');
    // capitalFlows.ts: lotes por déficit de los depósitos emparejados.
    const flujos = await plan(SQL_LOTES_POR_DEFICIT, [idsImportadas.slice(0, 5)]);
    expect(flujos).toContain('idx_fifo_lots_open_tx');
    expect(flujos).not.toContain('Seq Scan on fifo_lots');
  });

  it('la búsqueda de comisiones enlazadas a una operación usa idx_transactions_linked', async () => {
    const p = await plan('SELECT id FROM transactions WHERE linked_tx_id = $1', [idsImportadas[0]]);
    expect(p).toContain('idx_transactions_linked');
  });

  it('la reversión quita los índices sin tocar los datos', async () => {
    const antes = await recuento();
    await pool.query(down);
    expect(await indices()).toEqual([]);
    expect(await recuento()).toEqual(antes);
    await pool.query(up);
  });
});
