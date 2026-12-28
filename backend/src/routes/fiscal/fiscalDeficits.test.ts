import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import ExcelJS from 'exceljs';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Ventas con lotes insuficientes (#709): recuento en Fiscal, detalle, aviso en
// la campana y opción prudente (la parte sin lote, con coste 0). Datos
// sintéticos; precio de mercado fijo de 100 por unidad.
const estado = vi.hoisted(() => ({ sinPrecio: new Set<string>() }));
vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: vi.fn((asset: string) => Promise.resolve(asset === 'EUR' ? 1 : estado.sinPrecio.has(asset) ? null : 100)),
}));
// El informe real, espiado para ver qué datos recibe (#709).
vi.mock('../../modules/fiscal/export/pdfExport', async original => {
  const real = await original<typeof import('../../modules/fiscal/export/pdfExport')>();
  return { ...real, writePdfExport: vi.fn(real.writePdfExport) };
});

const CLAVE = 'fifo_deficit_coste_cero';
let testDb: TestDatabase;
let db: typeof import('../../db/client')['db'];
let pool: typeof import('../../db/client')['pool'];
let runFifoEngine: typeof import('../../modules/fifo/engine')['runFifoEngine'];
let collectNotifications: typeof import('../../modules/notifications/collect')['collectNotifications'];
let app: import('express').Express;
const W = { spot: '', fria: '' };

interface Tx { op: string; ts: string; asset?: string; amount: number; eur?: number; cost?: { asset: string; amount: number }; fee?: { asset: string; amount: number }; wallet?: string; dest?: string; justificada?: boolean }
async function tx(f: Tx): Promise<string> {
  const id = randomUUID();
  const cost = f.cost ?? (f.eur !== undefined ? { asset: 'EUR', amount: f.eur } : null);
  await db.query(
    `INSERT INTO transactions (id, operation_type, timestamp, asset, amount, amount_net, cost_asset, cost_amount, fee_asset, fee_amount, wallet_id, destination_wallet_id, perdida_justificada)
     VALUES ($1, $2::operation_type, $3, $4, $5, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [id, f.op, f.ts, f.asset ?? 'AAA', f.amount, cost?.asset ?? null, cost?.amount ?? null, f.fee?.asset ?? null, f.fee?.amount ?? null,
      f.wallet ?? W.spot, f.dest ?? null, f.justificada ?? false],
  );
  return id;
}
const activar = (v = 'true') => db.query(`INSERT INTO app_config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2`, [CLAVE, v]);
const resumen = async (y = 2024) => (await request(app).get(`/api/fiscal/${y}/summary`)).body;
const campana = async () => (await collectNotifications()).find(n => n.id === 'lotes-insuficientes');

/** Compra 1 AAA por 50 € y vende 3 por 300 €: faltan 2. */
async function ventaConDeficit(): Promise<string> {
  await tx({ op: 'BUY', ts: '2024-01-01T10:00:00Z', amount: 1, eur: 50 });
  return tx({ op: 'SELL', ts: '2024-06-01T10:00:00Z', amount: 3, eur: 300 });
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  const dbClient = await import('../../db/client');
  db = dbClient.db;
  pool = dbClient.pool;
  ({ runFifoEngine } = await import('../../modules/fifo/engine'));
  ({ collectNotifications } = await import('../../modules/notifications/collect'));
  app = (await import('../../app')).default;
  W.spot = (await db.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  W.fria = (await db.query(`INSERT INTO wallets (name, type) VALUES ('Fría sintética', 'hardware') RETURNING id`)).rows[0].id;
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

beforeEach(async () => {
  estado.sinPrecio.clear();
  for (const t of ['fifo_shortfalls', 'fifo_sin_precio', 'fifo_lot_consumptions', 'fifo_lots', 'transactions']) await db.query(`DELETE FROM ${t}`);
  await db.query('DELETE FROM app_config WHERE key = $1', [CLAVE]);
});

describe('aviso de lotes insuficientes (#709)', () => {
  it('con la opción desactivada el resultado es el de siempre y Fiscal lo avisa', async () => {
    const venta = await ventaConDeficit();
    await runFifoEngine();
    const r = await resumen();
    // Solo la unidad con lote: 100 - 50.
    expect(r.netoPatrimonial).toBeCloseTo(50, 6);
    expect(r.numOperacionesPatrimoniales).toBe(1);
    expect(r).toMatchObject({ operacionesConDeficit: 1, deficitsCosteCero: 0 });
    expect((await resumen(2023)).operacionesConDeficit).toBe(0);
    const det = await request(app).get('/api/fiscal/2024/deficits');
    expect(det.body).toEqual([{ id: venta, fecha: '2024-06-01', tipo: 'SELL', activos: ['AAA'] }]);
    expect((await request(app).get('/api/fiscal/abc/deficits')).status).toBe(400);
  });

  it('sin déficit no hay aviso ni en Fiscal ni en la campana', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T10:00:00Z', amount: 3, eur: 150 });
    await tx({ op: 'SELL', ts: '2024-06-01T10:00:00Z', amount: 3, eur: 300 });
    await runFifoEngine();
    expect((await resumen()).operacionesConDeficit).toBe(0);
    expect(await campana()).toBeUndefined();
  });

  it('una operación con déficit en dos activos cuenta una vez', async () => {
    const id = await tx({ op: 'SELL', ts: '2024-06-01T10:00:00Z', amount: 3, eur: 300, fee: { asset: 'BNB', amount: 0.1 } });
    await runFifoEngine();
    expect((await resumen()).operacionesConDeficit).toBe(1);
    expect((await request(app).get('/api/fiscal/2024/deficits')).body).toEqual([expect.objectContaining({ id, activos: ['AAA', 'BNB'] })]);
  });

  it('un traspaso sin saldo no cuenta en Fiscal (no tributa), pero sí en la campana; su comisión de red sí cuenta', async () => {
    await tx({ op: 'WITHDRAW', ts: '2024-03-01T10:00:00Z', amount: 5, dest: W.fria });
    await runFifoEngine();
    expect((await resumen()).operacionesConDeficit).toBe(0);
    expect((await campana())?.count).toBe(1);
    await tx({ op: 'WITHDRAW', ts: '2024-04-01T10:00:00Z', amount: 5, dest: W.fria, fee: { asset: 'AAA', amount: 1 } });
    await runFifoEngine();
    expect((await resumen()).operacionesConDeficit).toBe(1);
  });

  it('una pérdida mayor que los lotes no cuenta: no infravalora el resultado, con o sin justificar', async () => {
    await tx({ op: 'LOST', ts: '2024-03-01T10:00:00Z', amount: 5 });
    await tx({ op: 'LOST', ts: '2024-04-01T10:00:00Z', amount: 5, justificada: true });
    await activar();
    await runFifoEngine();
    expect(await resumen()).toMatchObject({ operacionesConDeficit: 0, netoPatrimonial: 0, numOperacionesPatrimoniales: 0, numNoComputables: 0 });
  });

  it('la campana avisa tras el recálculo, con los activos y la más antigua, también tras un alta manual', async () => {
    const venta = await ventaConDeficit();
    await runFifoEngine();
    expect(await campana()).toMatchObject({ type: 'warning', category: 'Fiscal', count: 1, txId: venta });
    expect((await campana())?.message).toContain('1 operación con lotes insuficientes (AAA)');
    const alta = await request(app).post('/api/transactions/manual').send({
      operationType: 'SELL_FIAT', asset: 'AAA', amount: 2, costAsset: 'EUR', costAmount: 100, wallet_id: W.spot, timestamp: '2024-07-01T10:00:00.000Z',
    });
    expect(alta.status, JSON.stringify(alta.body)).toBeLessThan(300);
    // El alta responde sin esperar al FIFO (#713).
    await (await import('../../modules/fifo/recalculo')).recalculosTerminados();
    expect((await campana())?.message).toContain('2 operaciones con lotes insuficientes (AAA)');
    // La pantalla final de «Nueva operación» también lo dice.
    const avisos = (await request(app).get(`/api/fifo/avisos/${alta.body.id ?? alta.body.transaction?.id}`)).body.avisos as string[];
    expect(avisos).toContainEqual(expect.stringMatching(/^Lotes insuficientes: faltan 2 AAA en tu historial\. Esa parte no se ha computado/));
  });

  it('el aviso nombra hasta cinco activos y cuenta el resto', async () => {
    const { textoDeficit } = await import('../../modules/fifo/avisoDeficit');
    expect(textoDeficit(1200, ['A', 'B', 'C', 'D', 'E', 'F', 'G'], { sinComputar: true, costeCero: false })).toContain('1.200 operaciones con lotes insuficientes (A, B, C, D, E y 2 más)');
  });

  it('la campana dice el efecto según la opción, y no habla de las ganancias si solo hay un traspaso', async () => {
    await tx({ op: 'WITHDRAW', ts: '2024-03-01T10:00:00Z', amount: 5, dest: W.fria, asset: 'BBB' });
    await runFifoEngine();
    expect((await campana())?.message).toContain('salió más de lo que hay registrado. Suele faltar');
    await ventaConDeficit();
    await runFifoEngine();
    expect((await campana())?.message).toContain('la ganancia de lo que falta no se ha computado, así que el resultado puede estar infravalorado');
    await activar();
    await runFifoEngine();
    const prudente = (await campana())?.message;
    expect(prudente).toContain('la parte sin lote que tributa se ha computado con coste 0');
    expect(prudente).not.toContain('infravalorado');
    const { textoDeficit } = await import('../../modules/fifo/avisoDeficit');
    expect(textoDeficit(2, ['A'], { sinComputar: true, costeCero: true })).toContain('parte de la ganancia de lo que falta no se ha computado');
  });

  it('ninguna exportación se bloquea', async () => {
    await ventaConDeficit();
    await activar();
    await runFifoEngine();
    for (const format of ['pdf', 'excel', 'csv', 'rentaweb']) {
      expect((await request(app).get(`/api/fiscal/2024/export?format=${format}`).buffer(true)).status, format).toBe(200);
    }
  });

  it('el PDF y el Excel reciben el recuento; el CSV y Renta WEB no cambian de formato', async () => {
    const { writePdfExport } = await import('../../modules/fiscal/export/pdfExport');
    await ventaConDeficit();
    await runFifoEngine();
    vi.mocked(writePdfExport).mockClear();
    await request(app).get('/api/fiscal/2024/export?format=pdf').buffer(true);
    expect(vi.mocked(writePdfExport).mock.calls[0][1].deficits).toEqual({ total: 1, costeCero: 0 });

    const xlsx = await request(app).get('/api/fiscal/2024/export?format=excel').buffer(true).parse((res, fin) => {
      const trozos: Buffer[] = [];
      res.on('data', (t: Buffer) => trozos.push(t));
      res.on('end', () => fin(null, Buffer.concat(trozos)));
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as never);
    expect(wb.worksheets[0].name).toBe('Aviso');

    for (const format of ['csv', 'rentaweb']) {
      expect((await request(app).get(`/api/fiscal/2024/export?format=${format}`).buffer(true)).text).not.toContain('insuficientes');
    }
  });

  it('con la opción desactivada, la fila lleva solo su parte de la transmisión y de la comisión', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T10:00:00Z', amount: 1, eur: 50 });
    await tx({ op: 'SELL', ts: '2024-06-01T10:00:00Z', amount: 3, eur: 300, fee: { asset: 'EUR', amount: 30 } });
    await runFifoEngine();
    const [ev] = (await request(app).get('/api/fiscal/2024/events')).body.fiscalEvents as Record<string, number>[];
    expect(ev.valorTransmisionEur).toBeCloseTo(100, 6);
    expect(ev.gastosTransmisionEur).toBeCloseTo(10, 6);
    expect(ev.gananciaPerdidaEur).toBeCloseTo(40, 6);
  });

  it('con una comisión mayor que lo cobrado, la fila también se reparte sobre lo vendido y no se avisa', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T10:00:00Z', amount: 1, eur: 50 });
    await tx({ op: 'SELL', ts: '2024-06-01T10:00:00Z', amount: 3, eur: 15, fee: { asset: 'EUR', amount: 30 } });
    await runFifoEngine();
    const [ev] = (await request(app).get('/api/fiscal/2024/events')).body.fiscalEvents as Record<string, number>[];
    expect(ev.valorTransmisionEur).toBeCloseTo(5, 6);
    expect(ev.gastosTransmisionEur).toBeCloseTo(10, 6);
    expect(ev.gananciaPerdidaEur).toBeCloseTo(-55, 6);
    expect((await resumen()).operacionesConDeficit).toBe(0);
  });

  it('sin precio, lo que falta sigue contando: puede haber ganancia sin declarar', async () => {
    estado.sinPrecio.add('AAA');
    await tx({ op: 'GIFT_SENT', ts: '2024-06-01T10:00:00Z', amount: 2 });
    for (const v of ['false', 'true']) {
      await activar(v);
      await runFifoEngine();
      expect(await resumen(), v).toMatchObject({ operacionesConDeficit: 1, deficitsCosteCero: 0 });
    }
  });
});

describe('opción prudente: la parte sin lote, con coste 0 (#709)', () => {
  it('la parte sin lote computa como ganancia entera y el aviso lo refleja', async () => {
    const venta = await ventaConDeficit();
    await activar();
    const r = await runFifoEngine();
    // 50 de la unidad con lote y 200 de las dos sin lote.
    expect(r.totalGainEur).toBeCloseTo(250, 6);
    expect(await resumen()).toMatchObject({ netoPatrimonial: 250, operacionesConDeficit: 1, deficitsCosteCero: 1 });
    const ev = (await request(app).get('/api/fiscal/2024/events')).body.fiscalEvents as Record<string, unknown>[];
    expect(ev.map(e => [e.cantidadTransmitida, e.valorTransmisionEur, e.valorAdquisicionEur, e.sinLote, e.fechaAdquisicion]))
      .toEqual(expect.arrayContaining([[1, 100, 50, false, '2024-01-01'], [2, 200, 0, true, '']]));
    // El hueco de datos se sigue avisando.
    expect((await campana())?.txId).toBe(venta);
  });

  it('desactivarla de nuevo devuelve el resultado de antes', async () => {
    await ventaConDeficit();
    await activar();
    await runFifoEngine();
    await activar('false');
    await runFifoEngine();
    expect((await resumen()).netoPatrimonial).toBeCloseTo(50, 6);
  });

  it('sin ningún lote en la wallet también computa, y no toca las unidades de otra wallet', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T10:00:00Z', amount: 4, eur: 40, wallet: W.fria });
    await tx({ op: 'SELL', ts: '2024-06-01T10:00:00Z', amount: 3, eur: 300 });
    await activar();
    await runFifoEngine();
    expect((await resumen()).netoPatrimonial).toBeCloseTo(300, 6);
    const abiertos = (await db.query('SELECT wallet_id, SUM(quantity_remaining)::float AS q, SUM(cost_basis_eur)::float AS c FROM fifo_lots WHERE NOT is_closed GROUP BY 1')).rows;
    expect(abiertos).toEqual([{ wallet_id: W.fria, q: 4, c: 40 }]);
  });

  it('la comisión de la venta se reparte también en la parte sin lote', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T10:00:00Z', amount: 1, eur: 50 });
    await tx({ op: 'SELL', ts: '2024-06-01T10:00:00Z', amount: 3, eur: 300, fee: { asset: 'EUR', amount: 30 } });
    await activar();
    await runFifoEngine();
    // 300 - 30 - 50.
    expect((await resumen()).netoPatrimonial).toBeCloseTo(220, 6);
    const ev = (await request(app).get('/api/fiscal/2024/events')).body.fiscalEvents as { valorTransmisionEur: number; gastosTransmisionEur: number }[];
    expect(ev.reduce((s, e) => s + e.valorTransmisionEur, 0)).toBeCloseTo(300, 6);
    expect(ev.reduce((s, e) => s + e.gastosTransmisionEur, 0)).toBeCloseTo(30, 6);
  });

  it('nunca crea una pérdida: si la comisión supera lo cobrado, la parte sin lote no computa ni se avisa', async () => {
    await tx({ op: 'SELL', ts: '2024-06-01T10:00:00Z', amount: 1, eur: 10, fee: { asset: 'EUR', amount: 30 } });
    await activar();
    await runFifoEngine();
    expect(await resumen()).toMatchObject({ netoPatrimonial: 0, operacionesConDeficit: 0, deficitsCosteCero: 0 });
  });

  it('la vista previa marca la parte sin lote en lugar de enseñar una compra que no existe', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T10:00:00Z', amount: 1, eur: 50 });
    await activar();
    const r = await request(app).post('/api/transactions/manual/preview').send({
      operationType: 'SELL_FIAT', asset: 'AAA', amount: 3, costAsset: 'EUR', costAmount: 300, wallet_id: W.spot, timestamp: '2024-06-01T10:00:00.000Z',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.efecto.consumos.map((c: { cantidad: number; sinLote: boolean }) => [c.cantidad, c.sinLote])).toEqual([[1, false], [2, true]]);
    expect(r.body.efecto.lotesNuevos).toEqual([]);
  });

  it('la donación sin lotes computa su ganancia', async () => {
    await tx({ op: 'GIFT_SENT', ts: '2024-06-01T10:00:00Z', amount: 2 });
    await activar();
    await runFifoEngine();
    expect((await resumen()).netoPatrimonial).toBeCloseTo(200, 6);
  });

  it('el lote sin coste no cuenta como compra: ni aviso de recompra ni historial previo en una permuta', async () => {
    await tx({ op: 'BUY', ts: '2023-01-01T10:00:00Z', amount: 1, eur: 500 });
    await tx({ op: 'SELL', ts: '2024-06-01T10:00:00Z', amount: 1, eur: 100 }); // pérdida real de 400
    await tx({ op: 'SELL', ts: '2024-06-10T10:00:00Z', amount: 1, eur: 100 }); // sin lote
    await tx({ op: 'SELL', ts: '2024-02-01T10:00:00Z', asset: 'BBB', amount: 1, eur: 100 }); // sin lote
    await tx({ op: 'BUY', ts: '2024-03-01T10:00:00Z', asset: 'CCC', amount: 1, cost: { asset: 'BBB', amount: 1 } });
    await activar();
    await runFifoEngine();
    const ev = (await request(app).get('/api/fiscal/2024/events')).body.fiscalEvents as { activoTransmitido: string; gananciaPerdidaEur: number; posiblePerdidaDiferida: boolean }[];
    expect(ev.find(e => e.gananciaPerdidaEur === -400)?.posiblePerdidaDiferida).toBe(false);
    // La permuta sigue abriendo su lote sintético a precio de mercado: resultado 0.
    expect(ev.filter(e => e.activoTransmitido === 'BBB').map(e => e.gananciaPerdidaEur).sort()).toEqual([0, 100]);
  });

  it('el detalle de Historial marca la parte sin lote y no la enseña como lote nuevo ni en Vida del lote', async () => {
    const venta = await ventaConDeficit();
    await activar();
    await runFifoEngine();
    const d = (await request(app).get(`/api/v1/transactions/${venta}/detalle`)).body;
    expect(d.fifo.consumed.map((c: { quantity: number; sin_lote: boolean }) => [c.quantity, c.sin_lote])).toEqual([[1, false], [2, true]]);
    expect(d.lotes_insuficientes).toEqual([{ asset: 'AAA', missing: 2, sin_efecto: 0, coste_cero: true, sin_computar: false }]);
    expect(d.fifo.opened).toEqual([]);
    expect(d.lots).toHaveLength(1);
    expect(d.fiscal.map((f: { acquired_at: string | null }) => f.acquired_at)).toEqual(['2024-01-01', null]);
    // El saldo corrido y las compras cerradas del activo no cambian por el lote sin coste.
    const ventas = (await request(app).get('/api/v1/fifo/sales/AAA')).body;
    expect(ventas.closedBuys).toHaveLength(1);
  });
});

// Devolución de margen sin lotes en la wallet (#847): los intereses son una
// transmisión (#705) y su déficit se anota como el de una venta; el principal
// que falte, sin efecto en Fiscal. La deuda se descuenta igualmente.
describe('devolución de margen sin lotes suficientes (#847)', () => {
  /** Préstamo de 100 AAA en Spot que se traspasa (entero o en parte) a la fría. */
  async function prestamoTraspasado(traspaso: number): Promise<void> {
    await tx({ op: 'MARGIN_BORROW', ts: '2024-01-01T10:00:00Z', amount: 100 });
    await tx({ op: 'TRANSFER_INTERNAL', ts: '2024-02-01T10:00:00Z', amount: traspaso, dest: W.fria });
  }
  const deficitsDe = async (id: string) => (await db.query(
    `SELECT requested::float AS requested, missing::float AS missing, efecto_fiscal FROM fifo_shortfalls
     WHERE transaction_id = $1 ORDER BY efecto_fiscal`, [id])).rows;

  it('sin lotes, anota el déficit de los intereses y Fiscal lo avisa como una venta', async () => {
    await prestamoTraspasado(100);
    const repago = await tx({ op: 'MARGIN_REPAY', ts: '2024-06-01T10:00:00Z', amount: 101 });
    await runFifoEngine();
    expect(await deficitsDe(repago)).toEqual([
      { requested: 100, missing: 100, efecto_fiscal: 'ninguno' },
      { requested: 1, missing: 1, efecto_fiscal: 'sin_computar' },
    ]);
    expect(await resumen()).toMatchObject({ operacionesConDeficit: 1, deficitsCosteCero: 0, netoPatrimonial: 0 });
    expect((await request(app).get('/api/fiscal/2024/deficits')).body).toEqual([{ id: repago, fecha: '2024-06-01', tipo: 'MARGIN_REPAY', activos: ['AAA'] }]);
    expect((await campana())?.count).toBeGreaterThanOrEqual(1);
    // El detalle separa el principal, sin efecto en Fiscal, de los intereses.
    const d = (await request(app).get(`/api/v1/transactions/${repago}/detalle`)).body;
    expect(d.lotes_insuficientes).toEqual([{ asset: 'AAA', missing: 101, sin_efecto: 100, coste_cero: false, sin_computar: true }]);
  });

  it('con la opción de coste 0, los intereses sin lote computan', async () => {
    await prestamoTraspasado(100);
    const repago = await tx({ op: 'MARGIN_REPAY', ts: '2024-06-01T10:00:00Z', amount: 101 });
    await activar();
    await runFifoEngine();
    expect((await deficitsDe(repago)).map(d => d.efecto_fiscal)).toEqual(['coste_cero', 'ninguno']);
    // 1 AAA de intereses a 100 € con coste 0.
    const r = await resumen();
    expect(r).toMatchObject({ operacionesConDeficit: 1, deficitsCosteCero: 1 });
    expect(r.netoPatrimonial).toBeCloseTo(100, 6);
    // El principal sin efecto no impide decir que los intereses computaron con coste 0.
    const d = (await request(app).get(`/api/v1/transactions/${repago}/detalle`)).body;
    expect(d.lotes_insuficientes).toEqual([{ asset: 'AAA', missing: 101, sin_efecto: 100, coste_cero: true, sin_computar: false }]);
  });

  it('la vista previa y el aviso tras guardar suman el principal y los intereses en un solo aviso por activo', async () => {
    await prestamoTraspasado(100);
    const datos = { operationType: 'MARGIN_REPAY', asset: 'AAA', amount: 101, wallet_id: W.spot, timestamp: '2024-06-01T10:00:00.000Z' };
    const previa = (await request(app).post('/api/transactions/manual/preview').send(datos)).body;
    expect(previa.efecto.faltantes).toEqual([{ asset: 'AAA', cantidad: 101, sinEfecto: 100, efecto: 'sin_computar' }]);
    expect(previa.warnings.filter((w: string) => w.startsWith('Lotes insuficientes'))).toEqual(['Lotes insuficientes en esa fecha: faltan 101 AAA en esta wallet (100 sin efecto en Fiscal).']);
    const alta = await request(app).post('/api/transactions/manual').send(datos);
    expect(alta.status, JSON.stringify(alta.body)).toBeLessThan(300);
    await (await import('../../modules/fifo/recalculo')).recalculosTerminados();
    const avisos = (await request(app).get(`/api/fifo/avisos/${alta.body.id ?? alta.body.transaction?.id}`)).body.avisos as string[];
    expect(avisos).toEqual([expect.stringMatching(/^Lotes insuficientes: faltan 101 AAA en tu historial \(100 sin efecto en Fiscal\)\. El resto no se ha computado/)]);
  });

  it('con lotes parciales, el principal consume lo que hay y anota lo que falta sin efecto fiscal', async () => {
    await prestamoTraspasado(60);
    const repago = await tx({ op: 'MARGIN_REPAY', ts: '2024-06-01T10:00:00Z', amount: 101 });
    await runFifoEngine();
    expect(await deficitsDe(repago)).toEqual([
      { requested: 100, missing: 60, efecto_fiscal: 'ninguno' },
      { requested: 1, missing: 1, efecto_fiscal: 'sin_computar' },
    ]);
    const consumos = (await db.query(
      `SELECT fiscal_event_type, SUM(quantity_consumed)::float AS q FROM fifo_lot_consumptions
       WHERE consuming_transaction_id = $1 GROUP BY 1`, [repago])).rows;
    expect(consumos).toEqual([{ fiscal_event_type: 'NONE', q: 40 }]);
    expect((await resumen()).operacionesConDeficit).toBe(1);
  });

  it('la deuda se descuenta sin lotes: una devolución posterior es de intereses', async () => {
    await prestamoTraspasado(100);
    const principal = await tx({ op: 'MARGIN_REPAY', ts: '2024-03-01T10:00:00Z', amount: 100 });
    await tx({ op: 'BUY', ts: '2024-04-01T10:00:00Z', amount: 1, eur: 50 });
    const intereses = await tx({ op: 'MARGIN_REPAY', ts: '2024-06-01T10:00:00Z', amount: 1 });
    await runFifoEngine();
    expect(await deficitsDe(principal)).toEqual([{ requested: 100, missing: 100, efecto_fiscal: 'ninguno' }]);
    expect(await deficitsDe(intereses)).toEqual([]);
    const fiscal = (await db.query(
      `SELECT SUM(quantity_consumed)::float AS q, SUM(proceeds_eur)::float AS p FROM fifo_lot_consumptions
       WHERE consuming_transaction_id = $1 AND fiscal_event_type <> 'NONE'`, [intereses])).rows[0];
    // Toda la devolución es de intereses: 1 AAA transmitido a 100 € (antes, principal sin efecto).
    expect(fiscal.q).toBeCloseTo(1, 9);
    expect(fiscal.p).toBeCloseTo(100, 6);
    expect(await resumen()).toMatchObject({ operacionesConDeficit: 0 });
  });

  it('sin deuda, la reubicación del FIFO global no se presenta como devolución del préstamo (#828)', async () => {
    await tx({ op: 'BUY', ts: '2024-01-01T10:00:00Z', amount: 1, eur: 50, wallet: W.fria });
    await tx({ op: 'BUY', ts: '2024-02-01T10:00:00Z', amount: 1, eur: 60 });
    const repago = await tx({ op: 'MARGIN_REPAY', ts: '2024-03-01T10:00:00Z', amount: 0.001 });
    await runFifoEngine();
    const d = (await request(app).get(`/api/v1/transactions/${repago}/detalle`)).body;
    expect(d.fifo.consumed.map((c: { wallet_name: string; fiscal_event_type: string; role: string; destination_name: string | null }) =>
      [c.wallet_name, c.fiscal_event_type, c.role, c.destination_name])).toEqual([
      ['Fría sintética', 'GAIN', 'intereses_margen', null],
      ['Binance Spot', 'NONE', 'reubicacion', 'Fría sintética'],
    ]);
  });
});
