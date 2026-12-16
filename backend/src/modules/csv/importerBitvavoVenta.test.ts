import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// #710: un CSV de Bitvavo con una venta y un tipo inventado se importa en lo conocido.
// Datos sintéticos; sin red (#359).
beforeAll(() => { vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true'); });
afterAll(() => { vi.unstubAllEnvs(); });

const HEADER = 'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address';
const CSV = Buffer.from([
  HEADER,
  'Europe/Madrid,2024-01-10,10:00:00,buy,SINT,50,EUR,2,EUR,-100.25,EUR,0.25,Completed,tx-buy,',
  'Europe/Madrid,2024-02-10,10:00:00,sell,SINT,-20,EUR,3,EUR,59.75,EUR,0.25,Completed,tx-sell,',
  'Europe/Madrid,2024-03-10,10:00:00,inventado,SINT,5,,,,,,,Completed,tx-otro,',
].join('\n'), 'utf-8');

let testDb: TestDatabase;
let pool: Pool;

describe('importar Bitvavo con venta y tipo desconocido (#710)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    pool = new Pool({ connectionString: testDb.connectionString });
    process.env.DATABASE_URL = testDb.connectionString;
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('la vista previa ofrece el tipo desconocido al asistente (#829) en lugar de listarlo como excluido', async () => {
    const { previewCsvFile } = await import('./importer');
    const r = await previewCsvFile(CSV, 'bitvavo');
    expect(r.validation.valid).toBe(true);
    expect(r.validation.unknownOperations).toEqual(['inventado']);
    expect(r.unknownOperationSamples['inventado']).toMatchObject({ asset: 'SINT', amount: 5 });
    expect(r.newCount).toBe(2);
    expect(r.excluidas).toEqual([]);
  });

  it('una fila de tipo desconocido sin fecha válida no se ofrece al asistente y queda excluida', async () => {
    const { previewCsvFile } = await import('./importer');
    const malo = Buffer.from([HEADER, 'Europe/Madrid,fecha,10:00:00,inventado,SINT,5,,,,,,,Completed,tx-x,'].join('\n'), 'utf-8');
    const r = await previewCsvFile(malo, 'bitvavo');
    expect(r.validation.unknownOperations).toEqual([]);
  });

  it('importa la compra y la venta, con su ganancia, y reporta la excluida', async () => {
    const { importCsvFile } = await import('./importer');
    const { runFifoEngine } = await import('../fifo/engine');
    const result = await importCsvFile(CSV, 'bitvavo.csv', {}, {}, undefined, undefined, 'bitvavo');
    expect(result.newTransactions).toBe(2);
    expect(result.ignoredRows).toBe(1);
    expect(result.errors).toEqual([expect.stringContaining('«inventado»')]);
    await runFifoEngine();
    const { rows } = await pool.query(
      `SELECT sum(proceeds_eur)::float AS cobrado, sum(cost_basis_consumed_eur)::float AS coste FROM fifo_lot_consumptions`,
    );
    expect(rows[0].cobrado).toBeCloseTo(59.75, 6);
    expect(rows[0].coste).toBeCloseTo(40.1, 6);
  });
});
