import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Operaciones valoradas sin precio en Fiscal (#706): recuento por ejercicio en
// /summary, detalle en /sin-precio y exportación sin bloquear. Una recompensa
// de 2023 sin precio (lote a coste 0) que se vende en 2024 cuenta en los dos
// ejercicios. Precios simulados. Datos sintéticos.
const estado = vi.hoisted(() => ({ sinPrecio: new Set<string>() }));
vi.mock('../../modules/prices/binance', () => ({
  getHistoricalPriceEur: vi.fn((asset: string) => Promise.resolve(asset === 'EUR' ? 1 : estado.sinPrecio.has(asset) ? null : 100)),
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('../../modules/fifo/engine')['runFifoEngine'];
let app: import('express').Express;
let walletId: string;
let recompensa: string;

async function tx(operation_type: string, timestamp: string, asset: string, amount: number, cost?: { asset: string; amount: number }): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, wallet_id)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8)`,
    [id, operation_type, timestamp, asset, amount, cost?.asset ?? null, cost?.amount ?? null, walletId],
  );
  return id;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  ({ runFifoEngine } = await import('../../modules/fifo/engine'));
  app = (await import('../../app')).default;
  walletId = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  recompensa = await tx('STAKING_REWARD', '2023-06-01T10:00:00Z', 'BBB', 5);
  await tx('SELL', '2024-06-01T10:00:00Z', 'BBB', 2, { asset: 'EUR', amount: 300 });
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

beforeEach(() => estado.sinPrecio.clear());

describe('Fiscal con operaciones valoradas sin precio (#706)', () => {
  it('summary da el recuento del ejercicio, también por un lote sin precio que se vende después', async () => {
    estado.sinPrecio.add('BBB');
    await runFifoEngine();
    const [s2023, s2024, s2022] = await Promise.all([2023, 2024, 2022].map(y => request(app).get(`/api/fiscal/${y}/summary`)));
    expect(s2023.body.operacionesSinPrecio).toBe(1);
    expect(s2024.body.operacionesSinPrecio).toBe(1);
    expect(s2022.body.operacionesSinPrecio).toBe(0);
  });

  it('el detalle lista la operación afectada, con su tipo y activo, para enlazarla', async () => {
    estado.sinPrecio.add('BBB');
    await runFifoEngine();
    const res = await request(app).get('/api/fiscal/2024/sin-precio');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: recompensa, fecha: '2023-06-01', tipo: 'STAKING_REWARD', activos: ['BBB'] }]);
    expect((await request(app).get('/api/fiscal/abc/sin-precio')).status).toBe(400);
  });

  it('el detalle de la operación en Historial dice qué activo se valoró sin precio', async () => {
    estado.sinPrecio.add('BBB');
    await runFifoEngine();
    expect((await request(app).get(`/api/v1/transactions/${recompensa}/detalle`)).body.sin_precio).toEqual(['BBB']);
    estado.sinPrecio.clear();
    await runFifoEngine();
    expect((await request(app).get(`/api/v1/transactions/${recompensa}/detalle`)).body.sin_precio).toEqual([]);
  });

  it('la exportación en PDF no se bloquea', async () => {
    estado.sinPrecio.add('BBB');
    await runFifoEngine();
    const res = await request(app).get('/api/fiscal/2024/export?format=pdf&secciones=resumen').buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
  });

  it('con un recálculo pendiente se exporta igual, el PDF recibe el aviso y el nombre del resto lo dice (#713)', async () => {
    await runFifoEngine();
    const pdf = await import('../../modules/fiscal/export/pdfExport');
    const { marcarRecalculoPendiente } = await import('../../modules/fifo/recalculoPendiente');
    const escribir = vi.spyOn(pdf, 'writePdfExport');
    const exportar = (format: string) => request(app).get(`/api/fiscal/2024/export?format=${format}`).buffer(true);
    try {
      expect((await exportar('pdf')).status).toBe(200);
      expect(escribir.mock.calls[0][1].recalculo).toBeUndefined();
      expect((await exportar('csv')).headers['content-disposition']).toContain('"fiscal_2024.csv"');
      await marcarRecalculoPendiente(pool);
      expect((await exportar('pdf')).status).toBe(200);
      expect(escribir.mock.calls[1][1].recalculo).toBe('fallido');
      for (const [f, nombre] of [['csv', 'fiscal_2024_provisional.csv'], ['rentaweb', 'fiscal_2024_rentaweb_provisional.csv'], ['excel', 'fiscal_2024_provisional.xlsx']]) {
        const res = await exportar(f);
        expect(res.status).toBe(200);
        expect(res.headers['content-disposition']).toBe(`attachment; filename="${nombre}"`);
      }
      // El Historial también exporta valores que salen de los lotes.
      expect((await request(app).get('/api/transactions/export.csv')).headers['content-disposition']).toMatch(/_provisional\.csv"$/);
    } finally {
      escribir.mockRestore();
      await runFifoEngine();
    }
  });

  it('con todos los precios disponibles el recuento es 0', async () => {
    await runFifoEngine();
    expect((await request(app).get('/api/fiscal/2024/summary')).body.operacionesSinPrecio).toBe(0);
    expect((await request(app).get('/api/fiscal/2024/sin-precio')).body).toEqual([]);
  });
});
