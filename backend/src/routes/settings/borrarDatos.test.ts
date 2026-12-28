import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import { ACTIVOS_DE_SERIE } from '../../modules/backup/borrarDatos';

// «Borrar todos los datos» (#723) contra una base aislada con datos sintéticos.
const { runFifoEngineMock } = vi.hoisted(() => ({ runFifoEngineMock: vi.fn(() => Promise.resolve({})) }));
vi.mock('../../modules/fifo/engine', async importOriginal => ({ ...await importOriginal<object>(), runFifoEngine: runFifoEngineMock }));
vi.mock('../../modules/prices/binance', async importOriginal => ({
  ...await importOriginal<object>(), loadAssetMetadata: vi.fn(() => Promise.resolve()), prefetchHistoricalPrices: vi.fn(() => Promise.resolve()),
}));

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;

async function count(table: string): Promise<number> {
  return Number((await pool.query(`SELECT COUNT(*) FROM ${table}`)).rows[0].count);
}

const VACIAS = ['transactions', 'raw_transactions', 'csv_imports', 'fifo_lots', 'fifo_lot_consumptions', 'fifo_shortfalls',
  'fifo_sin_precio', 'price_cache', 'price_momento', 'price_close_daily', 'cobertura_revisiones', 'plan_ventas', 'fiscal_declaraciones'];

async function seed(): Promise<void> {
  const spot = (await pool.query(`SELECT id FROM wallets WHERE name = 'Binance Spot'`)).rows[0].id;
  const imp = (await pool.query(`INSERT INTO csv_imports (filename, file_hash, row_count, exchange) VALUES ('sint.csv', 'fh-723', 1, 'binance') RETURNING id`)).rows[0].id;
  const tx = (await pool.query(
    `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, import_id)
     VALUES ('DEPOSIT_CRYPTO', '2024-03-01T10:00:00Z', 'SINT', 2, 2, $1, $2) RETURNING id`, [spot, imp])).rows[0].id;
  await pool.query(
    `INSERT INTO raw_transactions (import_id, user_id, time, account, operation, coin, change, remark, row_hash, transaction_id, original_row)
     VALUES ($1, '', '2024-03-01T10:00:00Z', 'Spot', 'Deposit', 'SINT', 2, '', 'rh-723', $2, '{}')`, [imp, tx]);
  await pool.query(`INSERT INTO fifo_shortfalls (transaction_id, asset, wallet_id, requested, missing) VALUES ($1, 'SINT', $2, 2, 1)`, [tx, spot]);
  await pool.query(`INSERT INTO fifo_sin_precio (transaction_id, asset) VALUES ($1, 'SINT')`, [tx]);
  await pool.query(`INSERT INTO price_cache (asset, price_date, price_eur, source) VALUES ('SINT', '2024-03-01', 5, 'test')`);
  await pool.query(`INSERT INTO price_momento (asset, momento, price_eur, fuente) VALUES ('SINT', '2024-03-01T10:00:00Z', 5, '1m')`);
  await pool.query(`INSERT INTO price_close_daily (asset, timezone, close_date, price_eur, source) VALUES ('SINT', 'Europe/Madrid', '2024-03-01', 5, 'binance_1h')`);
  await pool.query(`INSERT INTO cobertura_revisiones (exchange, tipo, desde, hasta) VALUES ('binance', 'hueco', '2024-01-01', '2024-01-31')`);
  await pool.query(`INSERT INTO plan_ventas (ejercicio, orden, asset, wallet_id, cantidad) VALUES (2024, 0, 'SINT', $1, 1)`, [spot]);
  await pool.query(`INSERT INTO fiscal_declaraciones (ejercicio, tipo, cifras) VALUES (2024, 'renta', '{"ganancia":1}')`);
  // Un activo creado por la detección de pares, uno con alerta y uno manual.
  // Dos de operaciones (una detectada y otra elegida del catálogo, con auto_detected = FALSE),
  // una con alerta y una con ajustes hechos a mano.
  await pool.query(`INSERT INTO asset_metadata (symbol, name, auto_detected) VALUES ('SINT', 'Sintética', TRUE), ('CATAL', 'Del catálogo', FALSE), ('CONALERTA', 'Con alerta', FALSE)`);
  await pool.query(`INSERT INTO asset_metadata (symbol, name, disabled_pairs) VALUES ('AJUSTADO', 'Ajustado', ARRAY['AJUSTADOBTC'])`);
  // Un activo con contrato en una red se conserva aunque ninguna operación lo use.
  await pool.query(`INSERT INTO asset_metadata (symbol, name) VALUES ('CONRED', 'Con contrato')`);
  await pool.query(`INSERT INTO network_assets (network_id, asset, contract_address) SELECT id, 'CONRED', '0xSINTETICO' FROM networks WHERE name = 'Ethereum'`);
  await pool.query(`INSERT INTO asset_icons (symbol, status) VALUES ('SINT', 'missing'), ('CATAL', 'missing'), ('BTC', 'missing')`);
  await pool.query(`INSERT INTO alertas (tipo, activo, sentido, precio) VALUES ('precio', 'CONALERTA', 'por_encima', 10)`);
  await pool.query(`INSERT INTO app_config (key, value) VALUES ('theme', 'dark') ON CONFLICT (key) DO UPDATE SET value = 'dark'`);
  await pool.query(`INSERT INTO app_config (key, value) VALUES ('fifo_recalculo_pendiente', 'x') ON CONFLICT (key) DO NOTHING`);
  await pool.query(`INSERT INTO claves_servicio (servicio, api_key_encrypted, api_key_iv) VALUES ('coingecko', '\\x01', '\\x02') ON CONFLICT DO NOTHING`);
  await pool.query(`INSERT INTO irpf_escalas (ejercicio, tipos) VALUES (2024, ARRAY[19, 21, 23, 27, 28])`);
}

describe('catálogo de serie (#723)', () => {
  it('ACTIVOS_DE_SERIE son exactamente los que siembra el esquema', async () => {
    const db = await createTestDatabase();
    const p = new Pool({ connectionString: db.connectionString });
    try {
      const { rows } = await p.query<{ symbol: string }>('SELECT symbol FROM asset_metadata');
      expect(rows.map(r => r.symbol).sort()).toEqual([...ACTIVOS_DE_SERIE].sort());
    } finally {
      await p.end();
      await db.teardown();
    }
  });
});

describe('DELETE /data/transactions: borrado total (#723)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });
    const { default: maintenance } = await import('./settingsMaintenance');
    const { default: backup } = await import('./settingsBackup');
    app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/settings', maintenance);
    app.use('/api/settings', backup);
    await seed();
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  it('sin confirmar no borra ni guarda copia', async () => {
    const res = await request(app).delete('/api/settings/data/transactions').send({});
    expect(res.status).toBe(400);
    expect(await count('transactions')).toBe(1);
    expect(await count('backup_snapshots')).toBe(0);
  });

  it('guarda la copia previa, vacía las tablas y conserva ajustes, claves, wallets y activos en uso', async () => {
    const res = await request(app).delete('/api/settings/data/transactions').send({ confirm: true });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.snapshotId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await pool.query('SELECT origen FROM backup_snapshots WHERE id = $1', [res.body.snapshotId])).rows[0].origen).toBe('borrado');

    for (const t of VACIAS) expect(await count(t), t).toBe(0);
    expect(await count('backup_snapshots')).toBe(1);
    const snap = (await pool.query('SELECT counts FROM backup_snapshots')).rows[0].counts;
    expect(snap.transactions).toBe(1);

    // Se conservan: ajustes, claves de servicio, escalas, wallets y el catálogo.
    expect((await pool.query(`SELECT value FROM app_config WHERE key = 'theme'`)).rows[0].value).toBe('dark');
    expect(await count('claves_servicio')).toBe(1);
    expect(await count('irpf_escalas')).toBe(1);
    expect(await count('wallets')).toBeGreaterThan(0);
    expect((await pool.query(`SELECT 1 FROM asset_metadata WHERE symbol = 'BTC'`)).rowCount).toBe(1);
    expect((await pool.query(`SELECT 1 FROM asset_metadata WHERE symbol IN ('AJUSTADO', 'CONALERTA', 'CONRED')`)).rowCount).toBe(3);
    expect(await count('alertas')).toBe(1);
    // Los activos sin uso se retiran, también el del catálogo, y sus logos; la marca de recálculo, también.
    expect((await pool.query(`SELECT 1 FROM asset_metadata WHERE symbol IN ('SINT', 'CATAL')`)).rowCount).toBe(0);
    expect((await pool.query(`SELECT symbol FROM asset_icons`)).rows).toEqual([{ symbol: 'BTC' }]);
    expect((await pool.query(`SELECT 1 FROM app_config WHERE key = 'fifo_recalculo_pendiente'`)).rowCount).toBe(0);
  });

  it('«Volver al estado anterior» restaura las operaciones, los avisos y el activo', async () => {
    const rows = (await request(app).get('/api/settings/backup/snapshots')).body as { id: string }[];
    expect(rows).toHaveLength(1);
    const back = await request(app).post(`/api/settings/backup/snapshots/${rows[0].id}/revert`).send({ confirm: true });
    expect(back.status).toBe(200);
    // Vuelve a calcularse todo lo que la copia no guarda (precios, lotes, déficits).
    await vi.waitFor(() => expect(runFifoEngineMock).toHaveBeenCalled());
    expect(await count('transactions')).toBe(1);
    expect(await count('raw_transactions')).toBe(1);
    expect(await count('csv_imports')).toBe(1);
    expect(await count('plan_ventas')).toBe(1);
    expect(await count('fiscal_declaraciones')).toBe(1);
    expect(await count('cobertura_revisiones')).toBe(1);
    expect((await pool.query(`SELECT 1 FROM asset_metadata WHERE symbol = 'SINT'`)).rowCount).toBe(1);
    expect((await pool.query(`SELECT value FROM app_config WHERE key = 'theme'`)).rows[0].value).toBe('dark');
  });

  it('borrar de nuevo con la cartera vacía no guarda copias vacías ni expulsa la buena', async () => {
    const primero = await request(app).delete('/api/settings/data/transactions').send({ confirm: true });
    const buena = primero.body.snapshotId as string;
    expect(buena).toBeTruthy();
    for (let i = 0; i < 3; i++) {
      const otra = await request(app).delete('/api/settings/data/transactions').send({ confirm: true });
      expect(otra.status).toBe(200);
      expect(otra.body.snapshotId).toBeNull();
    }
    const snaps = (await request(app).get('/api/settings/backup/snapshots')).body as { id: string; counts: { transactions: number } }[];
    expect(snaps).toHaveLength(1);
    expect(snaps[0].id).toBe(buena);
    expect(snaps[0].counts.transactions).toBe(1);
    // Se deja el estado como lo esperan los demás tests.
    expect((await request(app).post(`/api/settings/backup/snapshots/${buena}/revert`).send({ confirm: true })).status).toBe(200);
  });

  it('un borrado a mitad de recálculo se rechaza sin tocar nada', async () => {
    const { intentarBloquearMotor } = await import('../../modules/fifo/engine');
    const holder = await pool.connect();
    try {
      await holder.query('BEGIN');
      expect(await intentarBloquearMotor(holder)).toBe(true);
      const res = await request(app).delete('/api/settings/data/transactions').send({ confirm: true });
      expect(res.status).toBe(409);
      expect(await count('transactions')).toBe(1);
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
    }
  });
});
