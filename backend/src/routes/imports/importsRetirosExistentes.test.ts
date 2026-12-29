import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Retiros ya importados (#330): completar direcciones con el historial de
// retiradas (Binance) o volviendo a subir el CSV (Bitvavo) y reasignar destinos.
// Precios mockeados (sin red); app importada tras fijar DATABASE_URL. Datos sintéticos.
vi.mock('../../modules/prices/binance', async (orig) => ({
  ...(await orig<typeof import('../../modules/prices/binance')>()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(1)),
  refreshLivePrices: vi.fn(() => Promise.resolve()),
  // Sin velas (#599): el precio del momento cae al del día simulado, sin red.
  fetchVelas: undefined,
}));

const BIN = 'User ID,Time,Account,Operation,Coin,Change,Remark';
const RET = 'Time,Coin,Network,Amount,Fee,Address,TXID,Status';
const BITV = 'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address';
const HASH = 'e'.repeat(64);
const binance = Buffer.from([BIN, '1,2024-05-01 09:00:00,Spot,Deposit,XRP,20,', '1,2024-05-10 10:20:00,Spot,Withdraw,XRP,-10.2,'].join('\n'));
const retiradas = Buffer.from([RET, `2024-05-10 10:00:00,XRP,XRP,10,0.2,rSinteticaLedger1,${HASH},Completed`].join('\n'));
const bitvavo = Buffer.from([BITV,
  'Europe/Amsterdam,2024-06-01,10:00:00,deposit,ADA,100,,,,,,,Completed,11111111-2222-3333-4444-555555555555,',
  'Europe/Amsterdam,2024-06-05,10:00:00,withdrawal,ADA,-50,,,,,ADA,0.5,Completed,11111111-2222-3333-4444-666666666666,addr1sinteticaBitvavo',
].join('\n'));

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;

describe('retiros ya importados (#330)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    const { importCsvFile } = await import('../../modules/csv/importer');
    // Importados ANTES de existir el historial de retiradas: sin dirección y a «Wallets externas».
    await importCsvFile(binance, 'binance.csv', { XRP: '__external__' }, {}, undefined, undefined, 'binance');
    await importCsvFile(bitvavo, 'bitvavo.csv', { ADA: '__external__' }, { [(await import('crypto')).createHash('sha256').update('11111111-2222-3333-4444-555555555555|2024-06-01|10:00:00|deposit|ADA|100').digest('hex')]: 0.3 }, undefined, undefined, 'bitvavo');
    // Simula retiros importados antes de #320, cuando no se guardaba la dirección.
    await pool.query(`UPDATE transactions SET counterparty_address = NULL, counterparty_network_id = NULL, tx_hash = NULL`);
    app = (await import('../../app')).default;
  }, 30000);
  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('subir solo el historial de retiradas empareja los retiros de Binance ya importados', async () => {
    const r = await request(app).post('/api/imports/preview').attach('withdrawals', retiradas, 'retiradas.csv');
    expect(r.status).toBe(200);
    expect(r.body.archivos).toEqual([]);
    expect(r.body.existentes).toHaveLength(1);
    expect(r.body.existentes[0]).toMatchObject({ exchange: 'binance', asset: 'XRP', destinoActual: '__external__', destino: { address: 'rSinteticaLedger1', network: 'XRP Ledger', txHash: HASH } });
  });

  it('volver a subir el CSV de Bitvavo ofrece completar la dirección de sus retiros', async () => {
    const r = await request(app).post('/api/imports/preview').attach('files', bitvavo, 'bitvavo.csv');
    expect(r.body.archivos[0].estado).toBe('sin_novedades');
    expect(r.body.existentes.map((e: { exchange: string; destino: { address: string } }) => [e.exchange, e.destino.address])).toEqual([['bitvavo', 'addr1sinteticaBitvavo']]);
  });

  it('guardar completa direcciones, reasigna el destino a una wallet propia y recalcula el FIFO', async () => {
    const wallet = (await pool.query(`INSERT INTO wallets (name, type, color) VALUES ('Ledger sintética', 'hardware', '#112233') RETURNING id`)).rows[0].id;
    const id = (await request(app).post('/api/imports/preview').attach('withdrawals', retiradas, 'r.csv')).body.existentes[0].id;

    const ajeno = await request(app).post('/api/imports/retiros-existentes')
      .field('reasignaciones', JSON.stringify({ '00000000-0000-0000-0000-000000000000': wallet })).attach('withdrawals', retiradas, 'r.csv');
    expect(ajeno.status).toBe(400);
    const sistema = (await pool.query(`SELECT id FROM wallets WHERE is_system = TRUE AND type = 'exchange' LIMIT 1`)).rows[0].id;
    const malDestino = await request(app).post('/api/imports/retiros-existentes')
      .field('reasignaciones', JSON.stringify({ [id]: sistema })).attach('withdrawals', retiradas, 'r.csv');
    expect(malDestino.status).toBe(400);
    expect((await pool.query(`SELECT counterparty_address FROM transactions WHERE id = $1`, [id])).rows[0].counterparty_address).toBeNull();

    // El recálculo va por la cola (#737): se agrupa con otros y cuenta en el estado.
    const cola = await import('../../modules/fifo/recalculo');
    const enCola = vi.spyOn(cola, 'recalcular');
    const ok = await request(app).post('/api/imports/retiros-existentes')
      .field('reasignaciones', JSON.stringify({ [id]: wallet })).attach('withdrawals', retiradas, 'r.csv');
    expect(ok.body).toEqual({ direcciones: 1, destinos: 1, comisiones: 1, retiradasRegistradas: 1, fifo: true });
    expect(enCola).toHaveBeenCalledTimes(1);
    enCola.mockRestore();
    const fila = (await pool.query(`SELECT counterparty_address, tx_hash, destination_wallet_id, amount::float AS amount, fee_asset, fee_amount::float AS fee FROM transactions WHERE id = $1`, [id])).rows[0];
    // Comisión de red separada (#335): llegan 10 XRP y 0,2 son comisión.
    expect(fila).toEqual({ counterparty_address: 'rSinteticaLedger1', tx_hash: HASH, destination_wallet_id: wallet, amount: 10, fee_asset: 'XRP', fee: 0.2 });
    // El FIFO consume la comisión como disposición: el lote movido a la wallet es de 10, no de 10,2.
    const enWallet = (await pool.query(`SELECT COALESCE(SUM(quantity_remaining), 0)::float AS q FROM fifo_lots WHERE wallet_id = $1 AND asset = 'XRP'`, [wallet])).rows[0].q;
    expect(enWallet).toBeCloseTo(10, 8);
    // El FIFO ya mueve el lote a la wallet propia.
    expect((await pool.query(`SELECT count(*)::int AS n FROM fifo_lots WHERE wallet_id = $1 AND asset = 'XRP'`, [wallet])).rows[0].n).toBeGreaterThan(0);

    // Ya completado: no vuelve a ofrecerse.
    expect((await request(app).post('/api/imports/preview').attach('withdrawals', retiradas, 'r.csv')).body.existentes).toEqual([]);
  });

  it('al reasignar, «Pérdida justificada» solo queda si la fila era una pérdida y lo sigue siendo (#708)', async () => {
    const { id, destination_wallet_id: propia } = (await pool.query(`SELECT id, destination_wallet_id FROM transactions WHERE asset = 'XRP' AND operation_type = 'WITHDRAW'`)).rows[0];
    const marcaTras = async (destino: string, previa: { tipo: string; justificada: boolean }) => {
      await pool.query(`UPDATE transactions SET operation_type = $2::operation_type, perdida_justificada = $3, destination_wallet_id = NULL, tx_hash = NULL, counterparty_address = NULL,
        amount = 10.2, amount_net = 10.2, fee_asset = NULL, fee_amount = NULL WHERE id = $1`, [id, previa.tipo, previa.justificada]);
      const r = await request(app).post('/api/imports/retiros-existentes')
        .field('reasignaciones', JSON.stringify({ [id]: destino })).attach('withdrawals', retiradas, 'r.csv');
      expect(r.status).toBe(200);
      return (await pool.query(`SELECT operation_type AS tipo, perdida_justificada AS justificada FROM transactions WHERE id = $1`, [id])).rows[0];
    };
    expect(await marcaTras('__gift__', { tipo: 'LOST', justificada: true })).toEqual({ tipo: 'GIFT_SENT', justificada: false });
    // Una marca suelta en un retiro (dato antiguo) no convierte la pérdida en justificada.
    expect(await marcaTras('__lost__', { tipo: 'WITHDRAW', justificada: true })).toEqual({ tipo: 'LOST', justificada: false });
    expect(await marcaTras(propia, { tipo: 'LOST', justificada: true })).toEqual({ tipo: 'WITHDRAW', justificada: false });
  });

  it('un retiro con dirección pero sin comisión separada (importado antes de #335) se ofrece y se corrige', async () => {
    // Deshace la comisión del caso anterior para simular un retiro importado antes del arreglo.
    await pool.query(`UPDATE transactions SET amount = amount + fee_amount, amount_net = amount_net + fee_amount, fee_asset = NULL, fee_amount = NULL WHERE asset = 'XRP' AND fee_amount IS NOT NULL`);
    const pre = await request(app).post('/api/imports/preview').attach('withdrawals', retiradas, 'r.csv');
    expect(pre.body.existentes).toHaveLength(1);
    expect(pre.body.existentes[0].destino.fee).toBeCloseTo(0.2, 10);
    const r = await request(app).post('/api/imports/retiros-existentes').attach('withdrawals', retiradas, 'r.csv');
    expect(r.body).toEqual({ direcciones: 0, destinos: 0, comisiones: 1, retiradasRegistradas: 0, fifo: true });
    expect((await pool.query(`SELECT amount::float AS a, fee_amount::float AS f FROM transactions WHERE asset = 'XRP' AND operation_type = 'WITHDRAW'`)).rows[0]).toEqual({ a: 10, f: 0.2 });
  });

  it('solo completar direcciones (sin reasignar) no recalcula el FIFO', async () => {
    const r = await request(app).post('/api/imports/retiros-existentes').attach('files', bitvavo, 'bitvavo.csv');
    // Bitvavo ya separaba la comisión en el parser: no hay nada que corregir.
    expect(r.body).toEqual({ direcciones: 1, destinos: 0, comisiones: 0, retiradasRegistradas: 0, fifo: false });
  });

  it('la importación de retiradas queda registrada una sola vez y la cobertura de Binance la refleja (#548)', async () => {
    const filas = (await pool.query(`SELECT filename, tipo, exchange, periodo_desde::text AS desde, periodo_hasta::text AS hasta, row_count FROM csv_imports WHERE tipo = 'retiradas'`)).rows;
    expect(filas).toEqual([{ filename: 'r.csv', tipo: 'retiradas', exchange: 'binance', desde: '2024-05-10', hasta: '2024-05-10', row_count: 1 }]);

    // Repetir el mismo fichero no cambia nada: ni registro nuevo ni datos.
    const antes = (await pool.query(`SELECT counterparty_address, tx_hash, amount::text, fee_amount::text FROM transactions ORDER BY id`)).rows;
    const otra = await request(app).post('/api/imports/retiros-existentes').attach('withdrawals', retiradas, 'otro-nombre.csv');
    expect(otra.body).toMatchObject({ direcciones: 0, destinos: 0, comisiones: 0, retiradasRegistradas: 0, fifo: false });
    expect((await pool.query(`SELECT count(*)::int AS n FROM csv_imports WHERE tipo = 'retiradas'`)).rows[0].n).toBe(1);
    expect((await pool.query(`SELECT counterparty_address, tx_hash, amount::text, fee_amount::text FROM transactions ORDER BY id`)).rows).toEqual(antes);

    // El historial de importaciones la lista con su periodo y sin operaciones.
    const lista = (await request(app).get('/api/imports')).body as { tipo: string; transaction_count: string; date_from: string }[];
    const ret = lista.find(i => i.tipo === 'retiradas')!;
    expect(ret.transaction_count).toBe('0');
    expect(ret.date_from.slice(0, 10)).toBe('2024-05-10');
    expect(lista.filter(i => i.tipo === 'transacciones').length).toBeGreaterThan(0);

    // El retiro de Binance (10/05) está cubierto por el historial.
    const cob = (await request(app).get('/api/imports/cobertura')).body as { exchange: string; retiradas: { estado: string; retiros: number; sinCubrir: number } | null }[];
    expect(cob.find(c => c.exchange === 'binance')!.retiradas).toMatchObject({ estado: 'completa', retiros: 1, sinCubrir: 0 });
  });

  it('un retiro fuera del periodo de los historiales de retiradas deja la cobertura en parcial (#548)', async () => {
    const { importCsvFile } = await import('../../modules/csv/importer');
    await importCsvFile(Buffer.from([BIN, '1,2024-09-01 09:00:00,Spot,Deposit,XRP,20,', '1,2024-09-15 10:20:00,Spot,Withdraw,XRP,-5,'].join('\n')), 'binance-sep.csv', { XRP: '__external__' }, {}, undefined, undefined, 'binance');
    const cob = (await request(app).get('/api/imports/cobertura')).body as { exchange: string; retiradas: { estado: string; sinCubrir: number } }[];
    expect(cob.find(c => c.exchange === 'binance')!.retiradas).toMatchObject({ estado: 'parcial', sinCubrir: 1 });
  });

  it('rechaza un historial de retiradas con columnas inesperadas y no registra nada (#548)', async () => {
    const r = await request(app).post('/api/imports/retiros-existentes').attach('withdrawals', Buffer.from('a,b,c\n1,2,3'), 'malo.csv');
    expect(r.status).toBe(400);
    expect((await pool.query(`SELECT count(*)::int AS n FROM csv_imports WHERE filename = 'malo.csv'`)).rows[0].n).toBe(0);
  });

  it('quitar la importación de retiradas no toca el FIFO ni los datos completados, y la cobertura vuelve a avisar (#548)', async () => {
    const id = (await pool.query(`SELECT id FROM csv_imports WHERE tipo = 'retiradas'`)).rows[0].id;
    // Su zona horaria no se corrige: va en UTC.
    const zona = await request(app).post(`/api/imports/${id}/zona-horaria`).send({ desfaseHoras: 2 });
    expect(zona.status).toBe(400);
    const antes = (await pool.query(`SELECT counterparty_address FROM transactions WHERE counterparty_address IS NOT NULL`)).rowCount;
    expect((await request(app).delete(`/api/imports/${id}`)).status).toBe(200);
    expect((await pool.query(`SELECT count(*)::int AS n FROM csv_imports WHERE tipo = 'retiradas'`)).rows[0].n).toBe(0);
    expect((await pool.query(`SELECT counterparty_address FROM transactions WHERE counterparty_address IS NOT NULL`)).rowCount).toBe(antes);
    const cob = (await request(app).get('/api/imports/cobertura')).body as { exchange: string; retiradas: { estado: string } }[];
    expect(cob.find(c => c.exchange === 'binance')!.retiradas.estado).toBe('falta');
  });
});
