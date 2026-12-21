import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Lo catalogado en el asistente de la revisión se importa con el tipo elegido (#829), en Binance
// y en Bitvavo, y una fila catalogada inválida rechaza la importación entera con su motivo.
// Datos sintéticos; fichero propio porque db/client se carga una vez por fichero.
// SINPRECIO no tiene precio histórico (0 es «sin precio»); el resto, 100.
const { precioMock } = vi.hoisted(() => ({ precioMock: vi.fn((a: string) => Promise.resolve(a === 'SINPRECIO' ? 0 : 100)) }));
vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: precioMock,
  refreshLivePrices: vi.fn(() => Promise.resolve()),
}));
vi.mock('../../modules/prices/coingecko', () => ({
  setCoinGeckoStatusCallback: vi.fn(),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
}));

const HEADER_BN = 'User ID,Time,Account,Operation,Coin,Change,Remark';
const HEADER_BV = 'Timezone,Date,Time,Type,Currency,Amount,Quote Currency,Quote Price,Received / Paid Currency,Received / Paid Amount,Fee currency,Fee amount,Status,Transaction ID,Address';
const binance = (rows: string[]) => Buffer.from([HEADER_BN, ...rows].join('\n'), 'utf-8');
const bitvavo = (rows: string[]) => Buffer.from([HEADER_BV, ...rows].join('\n'), 'utf-8');
const eventos = (text: string): Array<{ phase: string; message: string }> =>
  text.split('\n\n').map(l => l.trim()).filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)));

const DEPOSITO_BN = '1,2024-03-01 09:00:00,Spot,Deposit,EUR,100,';
const DESCONOCIDA_BN = '1,2024-03-02 10:00:00,Spot,Mystery Bonus,ABC,5,';
const DESCONOCIDA_BN_2 = '1,2024-03-03 10:00:00,Spot,Mystery Bonus,ABC,7,';
const DEPOSITO_BV = 'Europe/Madrid,2024-03-01,09:00:00,deposit,EUR,100,,,,,,,Completed,tx-1,';
const DESCONOCIDA_BV = 'Europe/Madrid,2024-03-02,10:00:00,staking,ABC,5,,,,,,,Completed,tx-2,';

describe('importar lo catalogado en el asistente (#829)', () => {
  let testDb: TestDatabase;
  let pool: Pool;
  let app: express.Express;
  let walletId: string;

  beforeAll(async () => {
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    walletId = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
    const { default: preview } = await import('./importsPreview');
    const { default: confirm } = await import('./importsConfirm');
    app = express();
    app.use('/api/imports', preview);
    app.use('/api/imports', confirm);
  });
  afterAll(async () => { await pool.end(); await testDb.teardown(); });

  const datos = (extra: Record<string, unknown> = {}) => ({
    operationType: 'AIRDROP', asset: 'ABC', amount: 5, pricePerUnit: 2, wallet_id: walletId,
    timestamp: '2024-03-02T10:00:00.000Z', ...extra,
  });
  const confirmar = (file: Buffer, exchange: string, resueltas: unknown, nombre: string) =>
    request(app).post('/api/imports/confirm').field('exchanges', JSON.stringify([exchange]))
      .field('resolvedOperations', JSON.stringify(resueltas)).attach('files', file, nombre);
  const operaciones = async (activo: string) =>
    (await pool.query(`SELECT operation_type, amount::float AS amount, import_id, manually_added, wallet_id FROM transactions WHERE asset = $1 ORDER BY timestamp`, [activo])).rows;

  it('Binance: una fila catalogada se importa con el tipo elegido, dentro de la importación', async () => {
    const res = await confirmar(binance([DEPOSITO_BN, DESCONOCIDA_BN]), 'binance', { 'Mystery Bonus': { applyToAll: false, data: datos() } }, 'bn-ok.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('done');
    const filas = await operaciones('ABC');
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ operation_type: 'AIRDROP', amount: 5, manually_added: false, wallet_id: walletId });
    expect(filas[0].import_id).not.toBeNull();
    // La fila queda registrada con su hash: reimportar un archivo solapado no la duplica.
    const solapado = await confirmar(binance([DEPOSITO_BN, DESCONOCIDA_BN, '1,2024-03-04 09:00:00,Spot,Deposit,EUR,10,']), 'binance', { 'Mystery Bonus': { applyToAll: false, data: datos() } }, 'bn-solapado.csv');
    expect(eventos(solapado.text).at(-1)?.phase).toBe('done');
    expect(await operaciones('ABC')).toHaveLength(1);
  });

  it('Binance: sin «aplicar a todas» solo se importa la primera fila y se avisa de las demás', async () => {
    const res = await confirmar(binance(['1,2024-04-01 09:00:00,Spot,Deposit,EUR,100,', DESCONOCIDA_BN.replace('ABC', 'ONE'), DESCONOCIDA_BN_2.replace('ABC', 'ONE')]), 'binance',
      { 'Mystery Bonus': { applyToAll: false, data: datos({ asset: 'ONE' }) } }, 'bn-una.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('done');
    expect(await operaciones('ONE')).toHaveLength(1);
    // Un solo aviso por tipo, con el recuento, y sin el aviso genérico de «excluidas» por las mismas filas.
    const avisos = ev.filter(e => e.message.includes('«Mystery Bonus»'));
    expect(avisos).toHaveLength(1);
    expect(avisos[0].message).toContain('1 fila(s) no se importan porque no se marcó');
    expect(ev.some(e => e.message.includes('excluidas del import'))).toBe(false);
    const resumen = (ev.at(-1) as unknown as { resumen: { catalogadasSinImportar: { etiqueta: string; filas: number; motivo: string }[] } }).resumen;
    expect(resumen.catalogadasSinImportar).toEqual([expect.objectContaining({ etiqueta: 'Mystery Bonus', filas: 1, motivo: 'solo_primera' })]);
  });

  it('Binance: con «aplicar a todas» cada fila toma su fecha, activo y cantidad', async () => {
    const res = await confirmar(binance(['1,2024-05-01 09:00:00,Spot,Deposit,EUR,100,', DESCONOCIDA_BN.replace('ABC', 'ALL'), DESCONOCIDA_BN_2.replace('ABC', 'ALL')]), 'binance',
      { 'Mystery Bonus': { applyToAll: true, data: datos({ asset: 'ALL' }) } }, 'bn-todas.csv');
    expect(eventos(res.text).at(-1)?.phase).toBe('done');
    const filas = await operaciones('ALL');
    expect(filas.map(f => f.amount)).toEqual([5, 7]);
  });

  it('una pérdida catalogada como justificada conserva la marca; las demás filas del tipo no la heredan (#708)', async () => {
    // ABC ya está en cartera por los casos anteriores.
    const res = await confirmar(binance(['1,2024-05-11 09:00:00,Spot,Deposit,EUR,100,', '1,2024-05-12 10:00:00,Spot,Mystery Loss,ABC,-1,', '1,2024-05-13 10:00:00,Spot,Mystery Loss,ABC,-2,']), 'binance',
      { 'Mystery Loss': { applyToAll: true, data: datos({ operationType: 'LOST', amount: 1, pricePerUnit: null, timestamp: '2024-05-12T10:00:00.000Z', perdidaJustificada: true }) } }, 'bn-perdida.csv');
    expect(eventos(res.text).at(-1)?.phase).toBe('done');
    const { rows } = await pool.query(`SELECT amount::float AS amount, perdida_justificada FROM transactions WHERE operation_type = 'LOST' ORDER BY timestamp`);
    expect(rows).toEqual([{ amount: 1, perdida_justificada: true }, { amount: 2, perdida_justificada: false }]);
  });

  it('con «aplicar a todas», las demás filas no heredan comisión, hash ni notas de la primera; wallet sí', async () => {
    const res = await confirmar(binance(['1,2024-05-10 09:00:00,Spot,Deposit,EUR,100,', DESCONOCIDA_BN.replace('ABC', 'HER'), DESCONOCIDA_BN_2.replace('ABC', 'HER')]), 'binance',
      { 'Mystery Bonus': { applyToAll: true, data: datos({ asset: 'HER', feeAsset: 'HER', feeAmount: 0.5, txHash: 'abc123', notes: 'solo la primera' }) } }, 'bn-herencia.csv');
    expect(eventos(res.text).at(-1)?.phase).toBe('done');
    const { rows } = await pool.query(`SELECT amount::float AS amount, fee_asset, fee_amount, tx_hash, notes, wallet_id FROM transactions WHERE asset = 'HER' ORDER BY timestamp`);
    expect(rows[0]).toMatchObject({ amount: 5, fee_asset: 'HER', tx_hash: 'abc123', notes: 'solo la primera', wallet_id: walletId });
    expect(Number(rows[0].fee_amount)).toBe(0.5);
    expect(rows[1]).toMatchObject({ amount: 7, fee_asset: null, fee_amount: null, tx_hash: null, wallet_id: walletId });
    expect(rows[1].notes).not.toBe('solo la primera');
  });

  it('con «aplicar a todas», el importe en euros manual de la primera no pasa a las demás: usan el precio de su día', async () => {
    const res = await confirmar(binance(['1,2024-05-20 09:00:00,Spot,Deposit,EUR,100,', DESCONOCIDA_BN.replace('ABC', 'PRE'), DESCONOCIDA_BN_2.replace('ABC', 'PRE')]), 'binance',
      { 'Mystery Bonus': { applyToAll: true, data: datos({ asset: 'PRE', pricePerUnit: 2 }) } }, 'bn-precio.csv');
    expect(eventos(res.text).at(-1)?.phase).toBe('done');
    const { rows } = await pool.query(`SELECT price_per_unit::float AS p FROM transactions WHERE asset = 'PRE' ORDER BY timestamp`);
    expect(rows.map(r => r.p)).toEqual([2, 100]);
  });

  it('con «aplicar a todas», una fila sin precio del día o con cantidad 0 se excluye con aviso y las demás se importan', async () => {
    const res = await confirmar(binance([
      '1,2024-05-25 09:00:00,Spot,Deposit,EUR,100,',
      '1,2024-05-26 10:00:00,Spot,Mystery Bonus,OKK,4,',
      '1,2024-05-27 10:00:00,Spot,Mystery Bonus,CERO,0,',
    ]), 'binance', { 'Mystery Bonus': { applyToAll: true, data: datos({ asset: 'OKK', amount: 4, timestamp: '2024-05-26T10:00:00.000Z', pricePerUnit: 2 }) } }, 'bn-excluir.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('done');
    const resumen = (ev.at(-1) as unknown as { resumen: { catalogadasSinImportar: { motivo: string; filas: number; ejemplos: { activo: string }[] }[] } }).resumen;
    expect(resumen.catalogadasSinImportar).toEqual(expect.arrayContaining([expect.objectContaining({ motivo: 'cantidad_cero', filas: 1 })]));
    expect(ev.some(e => e.message.includes('excluidas del import'))).toBe(false);
    expect(await operaciones('CERO')).toHaveLength(0);
    expect(await operaciones('OKK')).toHaveLength(1);
  });

  it('con «aplicar a todas», una fila sin precio histórico de su día se excluye en lugar de rechazar el archivo', async () => {
    const res = await confirmar(binance([
      '1,2024-06-02 09:00:00,Spot,Deposit,EUR,100,',
      '1,2024-06-03 10:00:00,Spot,Mystery Bonus,OKP,4,',
      '1,2024-06-04 10:00:00,Spot,Mystery Bonus,SINPRECIO,3,',
    ]), 'binance', { 'Mystery Bonus': { applyToAll: true, data: datos({ asset: 'OKP', amount: 4, timestamp: '2024-06-03T10:00:00.000Z', pricePerUnit: 2 }) } }, 'bn-sinprecio.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('done');
    const resumen = (ev.at(-1) as unknown as { resumen: { catalogadasSinImportar: { motivo: string; filas: number; ejemplos: { activo: string }[] }[] } }).resumen;
    expect(resumen.catalogadasSinImportar).toEqual([expect.objectContaining({ motivo: 'sin_precio', filas: 1, ejemplos: [expect.objectContaining({ activo: 'SINPRECIO' })] })]);
    expect(await operaciones('OKP')).toHaveLength(1);
    expect(await operaciones('SINPRECIO')).toHaveLength(0);
  });

  it('una venta catalogada puede vender un activo que entra con el propio archivo', async () => {
    const res = await confirmar(bitvavo([
      'Europe/Madrid,2024-06-11,09:00:00,buy,PROPIO,10,EUR,2,EUR,-20,EUR,0,Completed,buy-propio,',
      'Europe/Madrid,2024-06-12,10:00:00,inventado,PROPIO,4,,,,,,,Completed,otro-propio,',
    ]), 'bitvavo', { inventado: { applyToAll: false, data: { operationType: 'GIFT_SENT', asset: 'PROPIO', amount: 4, pricePerUnit: 2, wallet_id: walletId, timestamp: '2024-06-12T10:00:00.000Z' } } }, 'bv-propio.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1), JSON.stringify(ev.at(-1))).toMatchObject({ phase: 'done' });
    expect((await operaciones('PROPIO')).map(o => o.operation_type)).toContain('GIFT_SENT');
  });

  it('en un lote, sin «aplicar a todas» se importa una sola fila por tipo, no una por archivo', async () => {
    const res = await request(app).post('/api/imports/confirm').field('exchanges', JSON.stringify(['binance', 'binance']))
      .field('resolvedOperations', JSON.stringify({ 'Mystery Bonus': { applyToAll: false, data: datos({ asset: 'LOT' }) } }))
      .attach('files', binance(['1,2024-07-01 09:00:00,Spot,Deposit,EUR,100,', DESCONOCIDA_BN.replace('ABC', 'LOT')]), 'lote-1.csv')
      .attach('files', binance(['1,2024-07-02 09:00:00,Spot,Deposit,EUR,50,', DESCONOCIDA_BN_2.replace('ABC', 'LOT')]), 'lote-2.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('done');
    expect(await operaciones('LOT')).toHaveLength(1);
    expect(ev.filter(e => e.message.includes('«Mystery Bonus»') && e.message.includes('no se importan'))).toHaveLength(1);
  });

  it('más de 50 tipos catalogados a la vez se rechaza', async () => {
    const muchos = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`tipo ${i}`, { applyToAll: false, data: { operationType: 'IGNORED' } }]));
    const res = await confirmar(binance([DEPOSITO_BN]), 'binance', muchos, 'muchos.csv');
    expect(eventos(res.text).at(-1)?.phase).toBe('error');
  });

  it('Binance: una fila catalogada con datos inválidos rechaza la importación entera con aviso', async () => {
    const antes = (await pool.query('SELECT count(*)::int AS n FROM csv_imports')).rows[0].n;
    const res = await confirmar(binance(['1,2024-06-01 09:00:00,Spot,Deposit,EUR,100,', DESCONOCIDA_BN.replace('ABC', 'BAD')]), 'binance',
      { 'Mystery Bonus': { applyToAll: false, data: datos({ asset: 'BAD', wallet_id: undefined }) } }, 'bn-mal.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('error');
    expect(ev.at(-1)?.message).toContain('«Mystery Bonus»');
    expect(ev.at(-1)?.message).toContain('wallet_id');
    expect(ev.at(-1)?.message).toContain('No se ha importado nada');
    expect(ev.some(e => e.phase === 'done')).toBe(false);
    expect((await pool.query('SELECT count(*)::int AS n FROM csv_imports')).rows[0].n).toBe(antes);
    expect(await operaciones('BAD')).toHaveLength(0);
  });

  it('Binance: un tipo de operación inventado o una cantidad negativa se rechazan con el esquema manual', async () => {
    for (const malos of [{ operationType: 'NO_EXISTE' }, { amount: -3 }]) {
      const res = await confirmar(binance([DEPOSITO_BN.replace('2024-03', '2024-07'), DESCONOCIDA_BN.replace('ABC', 'ZZZ')]), 'binance',
        { 'Mystery Bonus': { applyToAll: false, data: datos({ asset: 'ZZZ', ...malos }) } }, 'bn-esquema.csv');
      expect(eventos(res.text).at(-1)?.phase).toBe('error');
    }
    expect(await operaciones('ZZZ')).toHaveLength(0);
  });

  it('Binance: ignorar un tipo no importa sus filas ni deja aviso de exclusión', async () => {
    const res = await confirmar(binance(['1,2024-08-01 09:00:00,Spot,Deposit,EUR,100,', DESCONOCIDA_BN.replace('ABC', 'IGN')]), 'binance',
      { 'Mystery Bonus': { applyToAll: true, data: { operationType: 'IGNORED' } } }, 'bn-ign.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('done');
    expect(await operaciones('IGN')).toHaveLength(0);
    expect(ev.some(e => e.message.includes('excluidas del import'))).toBe(false);
  });

  it('sin resolver, la fila desconocida se excluye con aviso y el resto se importa, como antes', async () => {
    const res = await request(app).post('/api/imports/confirm').field('exchanges', JSON.stringify(['binance']))
      .attach('files', binance(['1,2024-09-01 09:00:00,Spot,Deposit,EUR,100,', DESCONOCIDA_BN.replace('ABC', 'SIN')]), 'bn-sin.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('done');
    expect(ev.some(e => e.message.includes('excluidas del import'))).toBe(true);
    expect(await operaciones('SIN')).toHaveLength(0);
  });

  it('Bitvavo: la vista previa ofrece el tipo desconocido al asistente y su confirmación lo importa', async () => {
    const archivo = bitvavo([DEPOSITO_BV, DESCONOCIDA_BV]);
    const vista = await request(app).post('/api/imports/preview').field('exchange', 'bitvavo').attach('file', archivo, 'bv.csv');
    expect(vista.body.validation.unknownOperations).toEqual(['staking']);
    expect(vista.body.unknownOperationSamples.staking).toMatchObject({ asset: 'ABC', amount: 5, originalLabel: 'staking', filas: 1 });
    expect(vista.body.excluidas).toEqual([]);

    const res = await confirmar(archivo, 'bitvavo', { staking: { applyToAll: false, data: datos({ operationType: 'STAKING_REWARD', asset: 'ABC' }) } }, 'bv.csv');
    expect(eventos(res.text).at(-1)?.phase).toBe('done');
    const filas = await operaciones('ABC');
    expect(filas.some(f => f.operation_type === 'STAKING_REWARD' && f.amount === 5)).toBe(true);
  });

  it('Bitvavo: una fila catalogada inválida rechaza la importación sin dejarla a medias', async () => {
    const antes = (await pool.query('SELECT count(*)::int AS n FROM transactions')).rows[0].n;
    const res = await confirmar(bitvavo([DEPOSITO_BV.replace('tx-1', 'tx-9'), DESCONOCIDA_BV.replace('tx-2', 'tx-8').replace('ABC', 'BVX')]), 'bitvavo',
      { staking: { applyToAll: false, data: datos({ operationType: 'STAKING_REWARD', asset: 'BVX', wallet_id: '00000000-0000-4000-8000-000000000000' }) } }, 'bv-mal.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('error');
    expect(ev.at(-1)?.message).toContain('«staking»');
    expect((await pool.query('SELECT count(*)::int AS n FROM transactions')).rows[0].n).toBe(antes);
  });

  it('Bitvavo: sin resolver, el tipo desconocido sigue excluyéndose con aviso (#710)', async () => {
    const res = await request(app).post('/api/imports/confirm').field('exchanges', JSON.stringify(['bitvavo']))
      .attach('files', bitvavo([DEPOSITO_BV.replace('tx-1', 'tx-7'), DESCONOCIDA_BV.replace('tx-2', 'tx-6').replace('ABC', 'NOP')]), 'bv-sin.csv');
    const ev = eventos(res.text);
    expect(ev.at(-1)?.phase).toBe('done');
    expect(ev.some(e => e.message.includes('no reconocido'))).toBe(true);
    expect(await operaciones('NOP')).toHaveLength(0);
  });

  it('resolvedOperations mal formado se rechaza', async () => {
    const res = await request(app).post('/api/imports/confirm').field('exchanges', JSON.stringify(['binance']))
      .field('resolvedOperations', '{"x":{"data":3}}').attach('files', binance([DEPOSITO_BN]), 'x.csv');
    expect(eventos(res.text).at(-1)?.phase).toBe('error');
  });
});
