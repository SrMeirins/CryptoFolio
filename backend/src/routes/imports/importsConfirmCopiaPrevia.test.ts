import { describe, expect, it, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Copia de seguridad previa a importar (#550): se hace antes de escribir nada, se puede
// desactivar y, si se puede hacer y falla, no se importa. Mismo montaje que importsConfirm.test.ts.
vi.mock('../../modules/prices/binance', () => ({
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
  getHistoricalPriceEur: vi.fn(() => Promise.resolve(100)),
  refreshLivePrices: vi.fn(() => Promise.resolve()),
}));
vi.mock('../../modules/prices/coingecko', () => ({
  setCoinGeckoStatusCallback: vi.fn(),
  prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
}));

const HEADER = 'User ID,Time,Account,Operation,Coin,Change,Remark';
let contador = 0;
// Cada llamada da un CSV distinto: el hash del archivo no puede repetirse entre tests.
const csvNuevo = () => Buffer.from([HEADER, `123,2024-07-01 10:00:${String(++contador).padStart(2, '0')},Spot,Withdraw,BTC,-0.5,`].join('\n'), 'utf-8');

function parseSseEvents(text: string): Array<{ phase: string; message: string }> {
  return text.split('\n\n').map(l => l.trim()).filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)));
}

let testDb: TestDatabase;
let pool: Pool;
let app: express.Express;
let dir: string;

const contarCsv = async () => Number((await pool.query('SELECT COUNT(*) FROM csv_imports')).rows[0].count);
const setAjuste = (key: string, value: string) => pool.query(
  'INSERT INTO app_config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', [key, value]);

describe('POST /api/imports/confirm: copia previa', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    const { default: router } = await import('./importsConfirm');
    app = express();
    app.use('/api/imports', router);
  });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cf-copia-previa-'));
    process.env.AUTO_BACKUP_DIR = dir;
    process.env.WALLET_SYNC_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    await pool.query("DELETE FROM app_config WHERE key IN ('import_backup_before')");
  });

  afterAll(async () => {
    delete process.env.AUTO_BACKUP_DIR;
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('hace la copia antes de importar y la deja cifrada en la carpeta', async () => {
    const res = await request(app).post('/api/imports/confirm').attach('file', csvNuevo(), 'a.csv');
    const events = parseSseEvents(res.text);
    const iCopia = events.findIndex(e => e.message === 'Copia de seguridad previa hecha');
    const iImport = events.findIndex(e => e.message.startsWith('Importando'));
    expect(iCopia).toBeGreaterThanOrEqual(0);
    expect(iCopia).toBeLessThan(iImport);
    expect(events.at(-1)?.phase).toBe('done');
    const ficheros = await readdir(dir);
    expect(ficheros).toHaveLength(1);
    expect(ficheros[0]).toMatch(/^cryptofolio-auto-.*\.json$/);
    await rm(dir, { recursive: true });
  });

  it('desactivada, no hace copia', async () => {
    await setAjuste('import_backup_before', 'false');
    const res = await request(app).post('/api/imports/confirm').attach('file', csvNuevo(), 'b.csv');
    expect(parseSseEvents(res.text).at(-1)?.phase).toBe('done');
    expect(await readdir(dir)).toHaveLength(0);
    await rm(dir, { recursive: true });
  });

  it('sin carpeta de copias avisa y sigue', async () => {
    delete process.env.AUTO_BACKUP_DIR;
    const res = await request(app).post('/api/imports/confirm').attach('file', csvNuevo(), 'c.csv');
    const events = parseSseEvents(res.text);
    expect(events.some(e => e.message.includes('No se ha hecho copia previa'))).toBe(true);
    expect(events.at(-1)?.phase).toBe('done');
    await rm(dir, { recursive: true });
  });

  it('si la copia falla, no se importa nada y el error no filtra rutas', async () => {
    // La «carpeta» es un fichero: crear la copia da error.
    const fichero = join(dir, 'no-es-carpeta');
    await writeFile(fichero, 'x');
    process.env.AUTO_BACKUP_DIR = fichero;
    const antes = await contarCsv();
    const res = await request(app).post('/api/imports/confirm').attach('file', csvNuevo(), 'd.csv');
    const events = parseSseEvents(res.text);
    expect(events.at(-1)?.phase).toBe('error');
    expect(events.at(-1)?.message).toContain('no se ha importado nada');
    expect(events.at(-1)?.message).not.toContain(dir);
    expect(await contarCsv()).toBe(antes);
    await rm(dir, { recursive: true });
  });
});
