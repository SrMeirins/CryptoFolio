import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// POST /confirm no tenía NINGÚN test propio pese a ser el endpoint más
// complejo de todo routes/ (SSE + 3 fases de negocio). binance/coingecko se
// mockean para no depender de red — el router se importa dinámicamente
// DESPUÉS de fijar DATABASE_URL (ver el comentario detallado en
// confirmImport.test.ts: un import estático de algo que toque db/client.ts
// se evaluaría antes de este beforeAll y cachearía el Pool equivocado).
const { getHistoricalPriceEurMock, loadAssetMetadataMock } = vi.hoisted(() => ({
  getHistoricalPriceEurMock: vi.fn(() => Promise.resolve(100)),
  loadAssetMetadataMock: vi.fn(() => Promise.resolve()),
}));
vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: loadAssetMetadataMock,
  getHistoricalPriceEur: getHistoricalPriceEurMock,
  refreshLivePrices: vi.fn(() => Promise.resolve()),
}));
vi.mock('../../modules/prices/coingecko', () => ({
  setCoinGeckoStatusCallback: vi.fn(),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
}));

const HEADER = 'User ID,Time,Account,Operation,Coin,Change,Remark';
function csv(rows: string[]): string {
  return [HEADER, ...rows].join('\n');
}

// supertest buffer el stream SSE completo en res.text — se parsea en eventos
// {phase, message, progress, total} a partir de las líneas "data: ...".
function parseSseEvents(text: string): Array<{ phase: string; message: string }> {
  return text
    .split('\n\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('data: '))
    .map(line => JSON.parse(line.slice('data: '.length)));
}

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;

describe('POST /api/imports/confirm', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });

    const { default: router } = await import('./importsConfirm');
    app = express();
    app.use('/api/imports', router);
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('sin fichero devuelve 400 (antes de entrar en SSE)', async () => {
    const res = await request(app).post('/api/imports/confirm');
    expect(res.status).toBe(400);
  });

  it('un CSV sin depósitos externos completa las 3 fases hasta "done"', async () => {
    const buffer = Buffer.from(csv([
      '123,2024-07-01 10:00:00,Spot,Withdraw,BTC,-0.5,',
    ]), 'utf-8');

    const res = await request(app).post('/api/imports/confirm').attach('file', buffer, 'test.csv');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const events = parseSseEvents(res.text);
    expect(events.some(e => e.phase === 'importing')).toBe(true);
    expect(events.some(e => e.phase === 'fifo')).toBe(true);
    expect(events.at(-1)?.phase).toBe('done');
  });

  it('el evento final trae el resumen estructurado y el FIFO informa de su avance (#324)', async () => {
    const buffer = Buffer.from(csv([
      '123,2024-08-01 10:00:00,Spot,Deposit,EUR,250,',
      '123,2024-08-02 10:00:00,Spot,Withdraw,ETH,-0.1,',
    ]), 'utf-8');
    const res = await request(app).post('/api/imports/confirm').attach('file', buffer, 'resumen.csv');
    const events = parseSseEvents(res.text) as Array<{ phase: string; message: string; progress?: number; total?: number; soloProgreso?: boolean; resumen?: Record<string, unknown> }>;

    const fin = events.at(-1)!;
    expect(fin.phase).toBe('done');
    expect(fin.resumen).toMatchObject({ archivo: 'resumen.csv', nuevas: 2, duplicadas: 0, precios: { necesarios: 0, obtenidos: 0, sinPrecio: [] } });
    expect(fin.resumen!.importId).toMatch(/^[0-9a-f-]{36}$/);
    expect(Array.isArray(fin.resumen!.avisos)).toBe(true);
    expect(Array.isArray(fin.resumen!.impacto)).toBe(true);
    // Los avisos van en lenguaje claro, sin identificadores internos.
    expect(JSON.stringify(fin.resumen!.avisos)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);

    const fifo = events.filter(e => e.phase === 'fifo' && e.soloProgreso);
    expect(fifo.length).toBeGreaterThan(0);
    expect(fifo.at(-1)).toMatchObject({ progress: fifo.at(-1)!.total });
  });

  it('si el FIFO falla por un error de la BD, termina en "error" sin "done" ni detalle interno (#703)', async () => {
    await pool.query(`ALTER TABLE fifo_lots ADD CONSTRAINT prueba_703_import CHECK (quantity_original <> 5.5)`);
    try {
      const buffer = Buffer.from(csv([
        '123,2024-09-01 10:00:00,Spot,Distribution,BTC,5.5,',
      ]), 'utf-8');
      const res = await request(app).post('/api/imports/confirm').attach('file', buffer, 'fallo.csv');
      const events = parseSseEvents(res.text);
      expect(events.some(e => e.phase === 'done')).toBe(false);
      const fin = events.at(-1)!;
      expect(fin.phase).toBe('error');
      expect(fin.message).toMatch(/no se pudo recalcular el FIFO/);
      // La interfaz no invita a reintentar: el archivo ya está importado.
      expect((fin as { fifoFallido?: boolean }).fifoFallido).toBe(true);
      expect(fin.message).not.toMatch(/prueba_703|constraint|restricción/i);
    } finally {
      await pool.query(`ALTER TABLE fifo_lots DROP CONSTRAINT prueba_703_import`);
    }
  });

  it('un CSV con depósito cripto externo sin coste asignado bloquea en el gate 0 (fase "error", nunca llega a importar)', async () => {
    const before = await pool.query('SELECT COUNT(*) FROM csv_imports');
    const buffer = Buffer.from(csv([
      '123,2024-07-02 10:00:00,Spot,Deposit,ETH,2,',
    ]), 'utf-8');

    const res = await request(app).post('/api/imports/confirm').attach('file', buffer, 'test.csv');

    const events = parseSseEvents(res.text);
    expect(events).toHaveLength(1);
    expect(events[0].phase).toBe('error');
    expect(events[0].message).toMatch(/Revisión requerida/);

    const after = await pool.query('SELECT COUNT(*) FROM csv_imports');
    expect(after.rows[0].count).toBe(before.rows[0].count);
  });

  it('el mismo depósito con depositCosts asignado sí importa', async () => {
    const buffer = Buffer.from(csv([
      '123,2024-07-03 10:00:00,Spot,Deposit,ETH,2,',
    ]), 'utf-8');

    // Hash determinista: igual que confirmImport.ts, se obtiene parseando primero.
    const { parseExchangeCsv } = await import('../../modules/csv/exchanges');
    const preparse = await parseExchangeCsv('binance', buffer);
    const hash = preparse.transactions.find(tx => tx.needsCostReview)!.rawRowHashes[0];

    const res = await request(app)
      .post('/api/imports/confirm')
      .field('depositCosts', JSON.stringify({ [hash]: 2000 }))
      .attach('file', buffer, 'test.csv');

    const events = parseSseEvents(res.text);
    expect(events.at(-1)?.phase).toBe('done');

    const tx = await pool.query(`SELECT price_per_unit, deposito_externo FROM transactions WHERE asset = 'ETH' AND notes LIKE '%externo%'`);
    expect(Number(tx.rows[0].price_per_unit)).toBe(2000);
    // Se guarda con la marca propia (#721), que no depende de la nota.
    expect(tx.rows[0].deposito_externo).toBe(true);
  });

  it('un depósito importado sin coste sigue bloqueando aunque se borre su nota (#721)', async () => {
    const buffer = Buffer.from(csv(['123,2024-07-04 10:00:00,Spot,Deposit,SOL,3,']), 'utf-8');
    const { parseExchangeCsv } = await import('../../modules/csv/exchanges');
    const hash = (await parseExchangeCsv('binance', buffer)).transactions.find(tx => tx.needsCostReview)!.rawRowHashes[0];
    const res = await request(app).post('/api/imports/confirm')
      .field('depositCosts', JSON.stringify({ [hash]: null }))
      .attach('file', buffer, 'test.csv');
    expect(parseSseEvents(res.text).at(-1)?.phase).toBe('done');
    const id = (await pool.query(`SELECT id FROM transactions WHERE asset = 'SOL' AND deposito_externo`)).rows[0].id;
    // Sin precio de mercado del día y con la nota borrada por el usuario.
    await pool.query(`UPDATE transactions SET notes = NULL, price_per_unit = NULL, cost_amount = NULL WHERE id = $1`, [id]);
    try {
      const otro = await request(app).post('/api/imports/confirm')
        .attach('file', Buffer.from(csv(['123,2024-07-05 10:00:00,Spot,Deposit,EUR,10,']), 'utf-8'), 'otro.csv');
      const final = parseSseEvents(otro.text).at(-1);
      expect(final?.phase).toBe('error');
      expect(final?.message).toMatch(/Revisión requerida/);
    } finally {
      await pool.query(`UPDATE transactions SET price_per_unit = 1, cost_amount = 3 WHERE id = $1`, [id]);
    }
  });

  it('un fichero con cabecera binaria (magic bytes) se rechaza sin llegar a parsear el CSV', async () => {
    const pngLike = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.from('resto del fichero')]);
    const res = await request(app).post('/api/imports/confirm').attach('file', pngLike, 'disfrazado.csv');

    // Desde #316 se rechaza al recibir el archivo, antes de abrir el stream: 400 con el motivo.
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/no es un CSV de texto/);
  });

  it('withdrawalDestinations inválido (no es un objeto) se reporta como fase "error"', async () => {
    const buffer = Buffer.from(csv(['123,2024-07-04 10:00:00,Spot,Withdraw,BTC,-0.1,']), 'utf-8');

    const res = await request(app)
      .post('/api/imports/confirm')
      .field('withdrawalDestinations', '["no","es","un","objeto"]')
      .attach('file', buffer, 'test.csv');

    const events = parseSseEvents(res.text);
    expect(events[0].phase).toBe('error');
    expect(events[0].message).toMatch(/withdrawalDestinations inválido/);
  });
  it('el nombre del archivo se guarda con la longitud acotada y el HTML como texto (#659)', async () => {
    const buffer = Buffer.from(csv(['123,2024-09-01 10:00:00,Spot,Deposit,EUR,10,']), 'utf-8');
    const res = await request(app).post('/api/imports/confirm').attach('file', buffer, { filename: `<img src=x>${'a'.repeat(300)}.csv`, contentType: 'text/csv' });
    expect(parseSseEvents(res.text).at(-1)?.phase).toBe('done');
    const r = await pool.query('SELECT filename FROM csv_imports WHERE filename LIKE $1', ['%img%']);
    expect(r.rows).toHaveLength(1);
    const nombre = r.rows[0].filename as string;
    expect(nombre.length).toBeLessThanOrEqual(120);
    expect(nombre.startsWith('<img src=x>')).toBe(true);
    expect(nombre.endsWith('.csv')).toBe(true);
  });
});
