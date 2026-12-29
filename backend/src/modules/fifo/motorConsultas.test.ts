import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Consultas y conexiones del motor (#737): durante su transacción no pide
// precios (ni a la red ni por otras conexiones del pool) y hace las mismas
// consultas con 30 días de operaciones que con 600: ninguna por lote ni por
// operación, salvo los guardados por bloques de 500 filas.
const { precioDia, precioMomento } = vi.hoisted(() => ({
  precioDia: vi.fn((asset: string, _fecha: Date) => Promise.resolve(asset === 'USDT' ? 0.9 : 100)),
  precioMomento: vi.fn((asset: string, _instante: Date) => Promise.resolve(asset === 'EUR' ? { precio: 1, fuente: '1m' } : { precio: 110, fuente: '1m' })),
}));
vi.mock('../prices/binance', () => ({ getHistoricalPriceEur: precioDia, loadAssetMetadata: vi.fn(() => Promise.resolve()) }));
vi.mock('../prices/momento', () => ({ getPrecioMomentoEur: precioMomento }));

let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let engine: typeof import('./engine');
let spot: string;
let staking: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  ({ db, pool } = await import('../../db/client'));
  engine = await import('./engine');
  spot = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  staking = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Staking'`)).rows[0].id;
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

/** Recompensas diarias, compras, ventas con comisión, traspasos y permutas: `dias` días. */
async function historial(dias: number): Promise<void> {
  await db.query('DELETE FROM fifo_lot_consumptions');
  await db.query('DELETE FROM fifo_lots');
  await db.query('DELETE FROM transactions');
  const filas: unknown[][] = [];
  const inicio = Date.UTC(2024, 0, 1, 8);
  for (let d = 0; d < dias; d++) {
    const t = (h: number) => new Date(inicio + d * 86_400_000 + h * 3_600_000);
    filas.push(['STAKING_REWARD', t(0), 'ETH', 0.01, null, null, null, null, staking, null]);
    if (d % 3 === 0) filas.push(['BUY', t(2), 'BTC', 0.1, 'EUR', 100, 'BNB', 0.001, spot, null]);
    if (d % 3 === 0) filas.push(['BUY', t(1), 'BNB', 1, 'EUR', 50, null, null, spot, null]);
    if (d % 5 === 4) filas.push(['SELL', t(3), 'BTC', 0.05, 'EUR', 60, 'BTC', 0.0001, spot, null]);
    if (d % 7 === 6) filas.push(['TRANSFER_INTERNAL', t(4), 'ETH', 0.02, null, null, 'ETH', 0.0001, staking, spot]);
    if (d % 9 === 8) filas.push(['BUY_CRYPTO', t(5), 'ETH', 0.5, 'BTC', 0.02, null, null, spot, null]);
  }
  for (const f of filas) {
    await db.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, fee_asset, fee_amount, wallet_id, destination_wallet_id, account)
       VALUES ($1::operation_type, $2, $3, $4, $4, $5, $6, $7, $8, $9, $10, 'Spot')`, f);
  }
}

/** Recalcula contando las consultas del motor y lo que se pide fuera de su transacción mientras dura. */
async function medir(): Promise<{ consultas: number; delPool: number; conexiones: number; precios: number; lotes: number }> {
  const medida = { consultas: 0, delPool: 0, conexiones: 0, precios: 0, lotes: 0 };
  await engine.conPrecios((precios, ultimo) => db.transaction(async client => {
    const query = vi.spyOn(pool, 'query');
    const connect = vi.spyOn(pool, 'connect');
    precioDia.mockClear();
    precioMomento.mockClear();
    const contado = new Proxy(client, {
      get(target, prop) {
        if (prop === 'query') return (...a: unknown[]) => { medida.consultas++; return (target.query as (...x: unknown[]) => unknown)(...a); };
        const v = Reflect.get(target, prop, target) as unknown;
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    }) as PoolClient;
    try {
      const r = await engine.ejecutarMotor(contado, undefined, { precios, ultimo });
      expect(r.errors).toEqual([]);
      medida.lotes = r.lotsCreated;
    } finally {
      medida.delPool = query.mock.calls.length;
      medida.conexiones = connect.mock.calls.length;
      medida.precios = precioDia.mock.calls.length + precioMomento.mock.calls.length;
      query.mockRestore();
      connect.mockRestore();
    }
  }));
  return medida;
}

describe('motor FIFO: consultas y conexiones por recálculo (#737)', () => {
  it('durante la transacción no pide precios ni usa otras conexiones del pool', async () => {
    await historial(30);
    const m = await medir();
    expect(m.lotes).toBeGreaterThan(30);
    expect(m.precios).toBe(0);
    expect(m.delPool).toBe(0);
    expect(m.conexiones).toBe(0);
  });

  it('las consultas no crecen con las operaciones ni con los lotes (sin SELECT por lote)', async () => {
    await historial(30);
    const pocas = await medir();
    await historial(600);
    const muchas = await medir();
    expect(muchas.lotes).toBeGreaterThan(pocas.lotes * 10);
    // Solo crecen los guardados por bloques de 500 filas (precios de las 600 recompensas): uno más.
    expect(muchas.consultas - pocas.consultas).toBeLessThanOrEqual(1);
    expect(muchas.consultas).toBeLessThan(25);
  }, 60_000);

  it('el mismo precio del día de USDT sirve a todos los lotes de ese día', async () => {
    await historial(30);
    precioDia.mockClear();
    await engine.runFifoEngine();
    const usdt = precioDia.mock.calls.filter(([a]) => a === 'USDT');
    const dias = new Set(usdt.map(([, f]) => f.toISOString().slice(0, 10)));
    expect(usdt.length).toBe(dias.size);
  });

  it('una operación nueva dentro de la transacción obtiene su precio fuera y se repite (sin valorarla a 0)', async () => {
    await historial(3);
    precioDia.mockClear();
    const { fifo } = await engine.conRecalculo(async client => {
      await client.query(
        `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, account)
         VALUES ('AIRDROP', '2024-06-01T10:00:00Z', 'SOL', 2, 2, $1, 'Spot')`, [spot]);
    });
    expect(fifo?.operacionesSinPrecio).toEqual([]);
    expect(precioDia).toHaveBeenCalledWith('SOL', new Date('2024-06-01T10:00:00Z'));
    const lote = await db.query(`SELECT cost_basis_eur::float AS coste FROM fifo_lots WHERE asset = 'SOL'`);
    expect(lote.rows[0].coste).toBeCloseTo(200, 6);
  });

  it('en el último intento no valora sin precio en silencio: aviso, marca puesta y otro recálculo (#737)', async () => {
    await historial(3);
    const { TablaPrecios } = await import('./preciosMotor');
    const marca = await import('./recalculoPendiente');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Sin tabla de precios: todo falta. Fuera del último intento, pide repetir sin escribir nada.
    await expect(db.transaction(c => engine.ejecutarMotor(c, undefined, { precios: new TablaPrecios() }))).rejects.toBeInstanceOf(engine.PreciosIncompletos);
    const r = await db.transaction(c => engine.ejecutarMotor(c, undefined, { precios: new TablaPrecios(), ultimo: true }));
    expect(r.preciosPendientes).toBeGreaterThan(0);
    expect(r.warnings).toContain(engine.avisoPreciosPendientes(r.preciosPendientes!));
    expect(await marca.leerMarca(db)).not.toBeNull();
    // Al confirmarlo, se programa otro recálculo por la cola, que deja la marca quitada.
    const cola = await import('./recalculo');
    engine.repetirSiFaltanPrecios(r);
    expect(await cola.estadoRecalculo()).toMatchObject({ estado: 'en-curso' });
    await cola.recalculosTerminados();
    expect(await cola.estadoRecalculo()).toEqual({ estado: 'ok' });
  });

  it('completarPrecios con el proveedor fallando guarda el error: la operación falla igual que antes, sin repetir', async () => {
    const { TablaPrecios, completarPrecios, fuenteDeTabla } = await import('./preciosMotor');
    const tabla = new TablaPrecios();
    const instante = new Date('2024-07-01T10:00:00Z');
    precioDia.mockRejectedValueOnce(new Error('Binance klines HTTP 503'));
    precioMomento.mockRejectedValueOnce(new Error('Binance klines HTTP 503'));
    await completarPrecios(tabla, [{ tipo: 'diario', symbol: 'SOL', instante }, { tipo: 'momento', symbol: 'SOL', instante }]);
    const faltan: unknown[] = [];
    const fuente = fuenteDeTabla(tabla, faltan as never);
    await expect(fuente.diario('SOL', instante)).rejects.toThrow('HTTP 503');
    await expect(fuente.momento('SOL', instante)).rejects.toThrow('HTTP 503');
    expect(faltan).toEqual([]);
  });

  it('la vista previa de una operación nueva corre el motor una sola vez si se le pasa a la precarga (#737)', async () => {
    await historial(30);
    const { simularEfecto } = await import('./simulacion');
    const fila = { activo: 'SOL', instante: new Date('2024-08-01T10:00:00Z') };
    const preparar = async (client: PoolClient) => (await client.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, account)
       VALUES ('AIRDROP', $1, $2, 2, 2, $3, 'Spot') RETURNING id`, [fila.instante, fila.activo, spot])).rows[0].id as string;
    const ajuste = (txs: import('./constants').Transaction[]) => {
      txs.push({ id: 'nueva', operation_type: 'AIRDROP', timestamp: fila.instante, asset: fila.activo, amount: 2, amount_net: 2,
        cost_asset: null, cost_amount: null, price_per_unit: null, fee_asset: null, fee_amount: null,
        wallet_id: spot, destination_wallet_id: null, destination_pending: false });
    };
    const pasadas = async (conAjuste: boolean) => {
      const tx = vi.spyOn(db, 'transaction');
      try {
        const efecto = await simularEfecto(preparar, conAjuste ? ajuste : undefined);
        expect(efecto.sinPrecio).toEqual([]);
        expect(efecto.lotesNuevos).toEqual([expect.objectContaining({ asset: 'SOL', costeBaseEur: 200 })]);
        return tx.mock.calls.length;
      } finally {
        tx.mockRestore();
      }
    };
    // Antes: la primera pasada descubría el precio que faltaba y repetía el motor.
    expect(await pasadas(false)).toBe(2);
    fila.instante = new Date('2024-08-02T10:00:00Z');
    expect(await pasadas(true)).toBe(1);
  });
  it('el bloqueo del motor se pide una vez por transacción y antes de escribir en transactions (#737, migración 044)', async () => {
    await historial(30);
    const { simularEfecto } = await import('./simulacion');
    const original = db.transaction.bind(db);
    let porTransaccion: string[][] = [];
    const tx = vi.spyOn(db, 'transaction').mockImplementation((async (fn: (c: PoolClient) => Promise<unknown>) => original(async client => {
      const sentencias: string[] = [];
      porTransaccion.push(sentencias);
      const anotado = new Proxy(client, {
        get(target, prop) {
          if (prop === 'query') return (...a: unknown[]) => { sentencias.push(String(a[0])); return (target.query as (...x: unknown[]) => unknown)(...a); };
          const v = Reflect.get(target, prop, target) as unknown;
          return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
        },
      }) as PoolClient;
      return fn(anotado);
    })) as typeof db.transaction);
    const nueva = async (client: PoolClient, dia: string) => (await client.query(
      `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, account)
       VALUES ('AIRDROP', $1, 'DOT', 1, 1, $2, 'Spot') RETURNING id`, [new Date(dia), spot])).rows[0].id as string;
    const comprobar = () => {
      // Sin ajuste de la precarga, el precio de DOT falta y hay un segundo intento: también con el bloqueo primero.
      expect(porTransaccion.length).toBeGreaterThan(1);
      for (const sentencias of porTransaccion) {
        const bloqueos = sentencias.map((q, i) => (q.includes('pg_advisory_xact_lock') ? i : -1)).filter(i => i >= 0);
        const escritura = sentencias.findIndex(q => /INSERT INTO transactions|UPDATE transactions/.test(q));
        expect(bloqueos).toHaveLength(1);
        expect(escritura).toBeGreaterThan(bloqueos[0]);
      }
    };
    try {
      await simularEfecto(c => nueva(c, '2024-09-01T10:00:00Z'));
      comprobar();
      porTransaccion = [];
      await engine.conRecalculo(c => nueva(c, '2024-09-02T10:00:00Z'));
      comprobar();
    } finally {
      tx.mockRestore();
    }
  });
});
