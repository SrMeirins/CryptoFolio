import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Rendimientos sin precio (#707): el motor guarda en la transacción el precio
// con el que abre el lote, Fiscal deja de sumarlos a 0 € y los cuenta aparte, y
// Pendientes permite indicar el precio. Precios simulados: los activos de
// `sinPrecio` no tienen precio en ninguna fuente. Datos sintéticos.
const estado = vi.hoisted(() => ({ sinPrecio: new Set<string>(), precios: new Map<string, number>() }));
vi.mock('../prices/binance', () => ({
  getHistoricalPriceEur: vi.fn((asset: string) => Promise.resolve(
    asset === 'EUR' ? 1 : estado.sinPrecio.has(asset) ? null : estado.precios.get(asset) ?? 100)),
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
}));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('./engine')['runFifoEngine'];
let app: import('express').Express;
let walletId: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  ({ runFifoEngine } = await import('./engine'));
  app = (await import('../../app')).default;
  walletId = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  // Activos del catálogo para las altas manuales (#720).
  await db.query(`INSERT INTO asset_metadata (symbol, name) VALUES ('BBB', 'BBB'), ('ZZZ', 'ZZZ') ON CONFLICT DO NOTHING`);
}, 30000);

afterAll(async () => {
  await (await import('./recalculo')).recalculosTerminados();
  await pool.end();
  await testDb.teardown();
});

beforeEach(async () => {
  await (await import('./recalculo')).recalculosTerminados();
  estado.sinPrecio.clear();
  estado.precios.clear();
  await db.query('DELETE FROM fifo_lot_consumptions');
  await db.query('DELETE FROM fifo_lots');
  await db.query('DELETE FROM fifo_shortfalls');
  await db.query('DELETE FROM fifo_sin_precio');
  await db.query('UPDATE transactions SET linked_tx_id = NULL');
  await db.query('DELETE FROM transactions');
});

async function tx(operation_type: string, timestamp: string, asset: string, amount: number, price: number | null = null): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, price_per_unit, wallet_id)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7)`,
    [id, operation_type, timestamp, asset, amount, price, walletId],
  );
  return id;
}

const precio = async (id: string) => {
  const v = (await db.query('SELECT price_per_unit FROM transactions WHERE id = $1', [id])).rows[0].price_per_unit;
  return v == null ? null : parseFloat(v);
};
const lote = async (id: string) => {
  const r = (await db.query('SELECT cost_basis_eur, price_per_unit_eur FROM fifo_lots WHERE open_transaction_id = $1', [id])).rows[0];
  return { coste: parseFloat(r.cost_basis_eur), precio: parseFloat(r.price_per_unit_eur) };
};

describe('precio de los rendimientos en la transacción (#707)', () => {
  it('tras el recálculo, un rendimiento importado sin precio guarda el de mercado y Fiscal lo valora como el lote', async () => {
    const staking = await tx('STAKING_REWARD', '2024-02-01T10:00:00Z', 'BBB', 2);
    const airdrop = await tx('AIRDROP', '2024-03-01T10:00:00Z', 'CCC', 5);

    await runFifoEngine();

    expect(await precio(staking)).toBe(100);
    expect(await precio(airdrop)).toBe(100);
    expect(await lote(staking)).toEqual({ coste: 200, precio: 100 });
    const s = (await request(app).get('/api/fiscal/2024/summary')).body;
    expect(s.totalRendimientos).toBe(200);
    expect(s.totalBaseGeneral).toBe(500);
    expect(s.numRendimientosSinPrecio).toBe(0);
    const ev = (await request(app).get('/api/fiscal/2024/events')).body;
    expect(ev.rendimientos.map((r: { valorEur: number; sinPrecio: boolean }) => [r.valorEur, r.sinPrecio]))
      .toEqual([[200, false], [500, false]]);
  });

  it('guarda el precio aunque la fecha tenga microsegundos, que se pierden al leerla', async () => {
    const id = await tx('AIRDROP', '2024-02-01T10:00:00.123987Z', 'BBB', 2);
    await runFifoEngine();
    expect(await precio(id)).toBe(100);
  });

  describe('si la operación cambia durante el recálculo (#713)', () => {
    /** Deja el motor real detenido justo antes de guardar los precios, aplica `cambio` y lo suelta. */
    async function cambiarDurante(cambio: () => Promise<unknown>) {
      const modulo = await import('./precioRendimiento');
      const original = modulo.guardarPreciosRendimiento;
      let soltar!: () => void;
      const parado = new Promise<void>(r => { soltar = r; });
      let llegado = false;
      const espia = vi.spyOn(modulo, 'guardarPreciosRendimiento').mockImplementationOnce(async (...args) => {
        llegado = true;
        await parado;
        return original(...args);
      });
      const enMarcha = runFifoEngine();
      try {
        await vi.waitFor(() => expect(llegado).toBe(true), { timeout: 10000 });
        await cambio();
      } finally {
        soltar();
        await enMarcha;
        espia.mockRestore();
      }
    }
    const alDia = async () => (await import('./recalculo')).recalculosTerminados();
    const editar = async (id: string, over: Record<string, unknown>) => {
      const r = await request(app).put(`/api/transactions/${id}`).send({
        operationType: 'STAKING_REWARD', asset: 'AAA', amount: 5, amountNet: 5, wallet_id: walletId, timestamp: '2024-02-01T10:00:00.000Z', ...over,
      });
      expect(r.status).toBe(200);
    };

    it('editada a otro activo sin precio: no hereda el del anterior y el siguiente recálculo pone el suyo', async () => {
      estado.precios.set('BBB', 7);
      const id = await tx('STAKING_REWARD', '2024-02-01T10:00:00Z', 'AAA', 5);
      await cambiarDurante(async () => {
        // Al editar aún no hay precio de BBB (si lo hubiera, lo guardaría la propia edición); llega después.
        estado.sinPrecio.add('BBB');
        await editar(id, { asset: 'BBB' });
        estado.sinPrecio.delete('BBB');
      });
      await alDia();
      expect(await precio(id)).toBe(7);
      expect(await lote(id)).toEqual({ coste: 35, precio: 7 });
    });

    it('editada a otra fecha, o a otro activo que no tiene precio: queda sin precio, no con el anterior', async () => {
      estado.sinPrecio.add('ZZZ');
      const id = await tx('STAKING_REWARD', '2024-02-01T10:00:00Z', 'AAA', 5);
      await cambiarDurante(() => editar(id, { asset: 'ZZZ' }));
      await alDia();
      expect(await precio(id)).toBeNull();
      expect((await db.query('SELECT 1 FROM fifo_sin_precio WHERE transaction_id = $1', [id])).rows).toHaveLength(1);

      // Solo cambia la fecha: el precio del primer día no vale para el segundo.
      const otra = await tx('AIRDROP', '2024-03-01T10:00:00Z', 'AAA', 5);
      await cambiarDurante(async () => {
        estado.sinPrecio.add('AAA');
        await editar(otra, { operationType: 'AIRDROP', timestamp: '2024-03-02T10:00:00.000Z' });
      });
      await alDia();
      expect(await precio(otra)).toBeNull();
    });

    it('restaurada a un original sin precio: no hereda el del activo editado', async () => {
      estado.precios.set('AAA', 7);
      const id = await tx('STAKING_REWARD', '2024-02-01T10:00:00Z', 'AAA', 5);
      // Edición a BBB sin precio, con la importada (AAA, precio NULL) como original.
      await editar(id, { asset: 'BBB' });
      await alDia();
      await db.query('UPDATE transactions SET price_per_unit = NULL WHERE id = $1', [id]);
      await cambiarDurante(async () => {
        expect((await request(app).post(`/api/v1/transactions/${id}/restaurar`)).status).toBe(200);
      });
      await alDia();
      const fila = (await db.query('SELECT asset, original_import FROM transactions WHERE id = $1', [id])).rows[0];
      expect(fila).toEqual({ asset: 'AAA', original_import: null });
      expect(await precio(id)).toBe(7);
      expect(await lote(id)).toEqual({ coste: 35, precio: 7 });
    });
  });

  it('respeta el precio ya registrado y no escribe precio en depósitos ni préstamos', async () => {
    const staking = await tx('STAKING_REWARD', '2024-02-01T10:00:00Z', 'BBB', 2, 40);
    const deposito = await tx('DEPOSIT_CRYPTO', '2024-02-02T10:00:00Z', 'BBB', 1);
    const prestamo = await tx('MARGIN_BORROW', '2024-02-03T10:00:00Z', 'BBB', 1);

    await runFifoEngine();

    expect(await precio(staking)).toBe(40);
    expect(await lote(staking)).toEqual({ coste: 80, precio: 40 });
    expect(await precio(deposito)).toBeNull();
    expect(await precio(prestamo)).toBeNull();
  });

  it('un rendimiento sin precio de mercado no suma 0 € en silencio: se cuenta y se lista aparte', async () => {
    estado.sinPrecio.add('ZZZ');
    await tx('STAKING_REWARD', '2024-02-01T10:00:00Z', 'BBB', 2);
    const sin = await tx('STAKING_REWARD', '2024-04-01T10:00:00Z', 'ZZZ', 3);

    await runFifoEngine();

    expect(await precio(sin)).toBeNull();
    const s = (await request(app).get('/api/fiscal/2024/summary')).body;
    expect(s.totalRendimientos).toBe(200);
    expect(s.numRendimientos).toBe(2);
    expect(s.numRendimientosSinPrecio).toBe(1);
    expect(s.operacionesSinPrecio).toBe(1);
    const lista = (await request(app).get('/api/fiscal/2024/sin-precio')).body;
    expect(lista).toEqual([{ id: sin, fecha: '2024-04-01', tipo: 'STAKING_REWARD', activos: ['ZZZ'] }]);
    const ev = (await request(app).get('/api/fiscal/2024/events')).body;
    const fila = ev.rendimientos.find((r: { txId: string }) => r.txId === sin);
    expect(fila).toMatchObject({ valorEur: 0, precioEur: null, sinPrecio: true });
  });

  it('antes del primer recálculo, un rendimiento sin precio ya aparece en el aviso de Fiscal', async () => {
    const sin = await tx('AIRDROP', '2024-05-01T10:00:00Z', 'BBB', 1);
    const lista = (await request(app).get('/api/fiscal/2024/sin-precio')).body;
    expect(lista.map((o: { id: string }) => o.id)).toEqual([sin]);
  });

  it('Pendientes lista el rendimiento sin precio y, al indicar el precio, recalcula y actualiza Fiscal', async () => {
    estado.sinPrecio.add('ZZZ');
    const sin = await tx('AIRDROP', '2024-04-01T10:00:00Z', 'ZZZ', 3);
    await runFifoEngine();

    const pendientes = (await request(app).get('/api/settings/rendimientos-sin-precio')).body;
    expect(pendientes).toEqual([expect.objectContaining({ id: sin, asset: 'ZZZ', operation_type: 'AIRDROP', historicalPrice: null })]);

    // Por la cola de recálculos (#737): se agrupa con otros, cuenta en el estado y deja sus avisos.
    const cola = await import('./recalculo');
    const enCola = vi.spyOn(cola, 'recalcular');
    const r = await request(app).post('/api/settings/bulk-set-costs').send({ updates: [{ id: sin, pricePerUnit: 7 }] });
    expect(r.status).toBe(200);
    expect(enCola).toHaveBeenCalledTimes(1);
    enCola.mockRestore();

    expect(await precio(sin)).toBe(7);
    const fila = (await db.query('SELECT cost_amount FROM transactions WHERE id = $1', [sin])).rows[0];
    expect(fila.cost_amount).toBeNull();
    expect(await lote(sin)).toEqual({ coste: 21, precio: 7 });
    expect((await request(app).get('/api/settings/rendimientos-sin-precio')).body).toEqual([]);
    const s = (await request(app).get('/api/fiscal/2024/summary')).body;
    expect(s.totalBaseGeneral).toBe(21);
    expect(s.numRendimientosSinPrecio).toBe(0);
    expect(s.operacionesSinPrecio).toBe(0);
  });

  it('bulk-set-costs rechaza un precio negativo sin tocar la transacción', async () => {
    const sin = await tx('AIRDROP', '2024-04-01T10:00:00Z', 'BBB', 3);
    const r = await request(app).post('/api/settings/bulk-set-costs').send({ updates: [{ id: sin, pricePerUnit: -1 }] });
    expect(r.status).toBe(400);
    expect(await precio(sin)).toBeNull();
  });
  it('un precio 0 en un rendimiento es un precio real: no se pisa ni cuenta como sin precio (decisión A)', async () => {
    estado.sinPrecio.add('ZZZ');
    const cero = await tx('AIRDROP', '2024-04-01T10:00:00Z', 'BBB', 3, 0);
    const ceroSinMercado = await tx('AIRDROP', '2024-04-02T10:00:00Z', 'ZZZ', 2, 0);

    await runFifoEngine();

    expect(await precio(cero)).toBe(0);
    expect(await precio(ceroSinMercado)).toBe(0);
    expect(await lote(cero)).toEqual({ coste: 0, precio: 0 });
    expect((await db.query('SELECT 1 FROM fifo_sin_precio')).rows).toEqual([]);
    const s = (await request(app).get('/api/fiscal/2024/summary')).body;
    expect(s.numRendimientosSinPrecio).toBe(0);
    expect(s.operacionesSinPrecio).toBe(0);
    expect(s.totalBaseGeneral).toBe(0);
    expect((await request(app).get('/api/fiscal/2024/sin-precio')).body).toEqual([]);
    expect((await request(app).get('/api/settings/rendimientos-sin-precio')).body).toEqual([]);
    const ev = (await request(app).get('/api/fiscal/2024/events')).body;
    expect(ev.rendimientos.map((r: { sinPrecio: boolean; precioEur: number | null }) => [r.sinPrecio, r.precioEur])).toEqual([[false, 0], [false, 0]]);
  });

  it('Pendientes acepta un precio 0 y el rendimiento deja de estar sin precio', async () => {
    estado.sinPrecio.add('ZZZ');
    const sin = await tx('AIRDROP', '2024-04-01T10:00:00Z', 'ZZZ', 3);
    await runFifoEngine();
    const r = await request(app).post('/api/settings/bulk-set-costs').send({ updates: [{ id: sin, pricePerUnit: 0 }] });
    expect(r.status).toBe(200);
    expect(await precio(sin)).toBe(0);
    expect((await request(app).get('/api/settings/rendimientos-sin-precio')).body).toEqual([]);
    expect((await request(app).get('/api/fiscal/2024/summary')).body.operacionesSinPrecio).toBe(0);
  });

  it('el alta manual de un rendimiento con precio 0 lo guarda a 0, no a precio de mercado', async () => {
    const r = await request(app).post('/api/transactions/manual').send({
      operationType: 'AIRDROP', asset: 'BBB', wallet_id: walletId, amount: 3, pricePerUnit: 0, timestamp: '2024-04-01T10:00:00.000Z',
    });
    expect(r.status).toBeLessThan(300);
    const fila = (await db.query(`SELECT price_per_unit FROM transactions WHERE operation_type = 'AIRDROP'`)).rows[0];
    expect(parseFloat(fila.price_per_unit)).toBe(0);
  });

  it('un rendimiento cobrado en EUR guarda 1 €/ud. y no queda sin precio', async () => {
    const eur = await tx('CASHBACK', '2024-04-01T10:00:00Z', 'EUR', 5);
    await runFifoEngine();
    expect(await precio(eur)).toBe(1);
    expect((await request(app).get('/api/fiscal/2024/summary')).body).toMatchObject({ totalBaseGeneral: 5, numRendimientosSinPrecio: 0 });
  });

  it('bulk-set-costs con un id que no es UUID responde 400, no 500', async () => {
    const r = await request(app).post('/api/settings/bulk-set-costs').send({ updates: [{ id: 'no-es-uuid', pricePerUnit: 1 }] });
    expect(r.status).toBe(400);
  });
});
