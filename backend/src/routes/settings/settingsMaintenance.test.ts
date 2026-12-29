import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// settingsMaintenance.ts no tenía NINGÚN test propio salvo
// fix-stale-withdrawals (fuga de err.message, cubierto en
// settingsErrorLeak.test.ts aparte). El guard { confirm: true } y la
// validación Zod de bulk-set-costs son nuevos — getHistoricalPriceEur se
// mockea para no depender de red en /pending-deposits.
const { getHistoricalPriceEurMock } = vi.hoisted(() => ({
  getHistoricalPriceEurMock: vi.fn(() => Promise.resolve(100)),
}));
vi.mock('../../modules/prices/binance', () => ({
  getHistoricalPriceEur: getHistoricalPriceEurMock,
  // La cola de recálculos (#737) carga los pares antes de recalcular.
  loadAssetMetadata: vi.fn(() => Promise.resolve()),
}));

let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;

describe('routes/settings — mantenimiento', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });

    const { default: router } = await import('./settingsMaintenance');
    app = express();
    app.use(express.json());
    app.use('/api/settings', router);
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  describe('DELETE /price-cache — guard de confirmación', () => {
    it('sin { confirm: true } en el body, rechaza con 400 y no borra nada', async () => {
      await pool.query(`INSERT INTO price_cache (asset, price_date, price_eur, source) VALUES ('BTC', '2024-01-01', 50000, 'test')`);

      const res = await request(app).delete('/api/settings/price-cache').send({});
      expect(res.status).toBe(400);

      const check = await pool.query('SELECT COUNT(*) FROM price_cache');
      expect(Number(check.rows[0].count)).toBe(1);
    });

    it('con { confirm: true }, borra todo el caché', async () => {
      const res = await request(app).delete('/api/settings/price-cache').send({ confirm: true });
      expect(res.status).toBe(200);
      expect(res.body.deleted).toBe(1);

      const check = await pool.query('SELECT COUNT(*) FROM price_cache');
      expect(Number(check.rows[0].count)).toBe(0);
    });

    it('confirm: false (no exactamente true) se rechaza igual que ausente', async () => {
      const res = await request(app).delete('/api/settings/price-cache').send({ confirm: false });
      expect(res.status).toBe(400);
    });
  });

  describe('DELETE /price-cache/failed', () => {
    it('sin guard de confirmación: borra solo los sentinels -1', async () => {
      await pool.query(`INSERT INTO price_cache (asset, price_date, price_eur, source) VALUES ('BTC', '2024-01-01', 50000, 'test')`);
      await pool.query(`INSERT INTO price_cache (asset, price_date, price_eur, source) VALUES ('LUNC', '2024-01-02', -1, 'test')`);

      const res = await request(app).delete('/api/settings/price-cache/failed');
      expect(res.status).toBe(200);
      expect(res.body.deleted).toBe(1);

      const remaining = await pool.query('SELECT asset FROM price_cache');
      expect(remaining.rows.map(r => r.asset)).toEqual(['BTC']);
      await pool.query('DELETE FROM price_cache');
    });
  });

  describe('DELETE /data/transactions — guard de confirmación', () => {
    it('sin { confirm: true }, rechaza con 400 y no borra nada', async () => {
      const wallet = await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet maintenance test', 'hardware') RETURNING id`);
      await pool.query(
        `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id)
         VALUES ('DEPOSIT_CRYPTO', NOW(), 'BTC', 1, 1, $1)`,
        [wallet.rows[0].id]
      );

      const res = await request(app).delete('/api/settings/data/transactions').send({});
      expect(res.status).toBe(400);

      const check = await pool.query('SELECT COUNT(*) FROM transactions');
      expect(Number(check.rows[0].count)).toBe(1);
    });

    it('con { confirm: true }, borra transacciones/lotes/imports/caché', async () => {
      await pool.query(`INSERT INTO app_config (key, value) VALUES ('fifo_recalculo_pendiente', 'true')`);
      const res = await request(app).delete('/api/settings/data/transactions').send({ confirm: true });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const check = await pool.query('SELECT COUNT(*) FROM transactions');
      expect(Number(check.rows[0].count)).toBe(0);
      expect((await pool.query(`SELECT 1 FROM app_config WHERE key = 'fifo_recalculo_pendiente'`)).rowCount).toBe(0);
    });
  });

  describe('POST /bulk-set-costs', () => {
    it('rechaza si updates no es un array (antes: aceptaba cualquier cosa con .length)', async () => {
      const res = await request(app).post('/api/settings/bulk-set-costs').send({ updates: 'no-es-un-array' });
      expect(res.status).toBe(400);
    });

    it('rechaza si updates está vacío', async () => {
      const res = await request(app).post('/api/settings/bulk-set-costs').send({ updates: [] });
      expect(res.status).toBe(400);
    });

    it('rechaza si pricePerUnit no es number', async () => {
      const res = await request(app).post('/api/settings/bulk-set-costs').send({ updates: [{ id: 'x', pricePerUnit: '100' }] });
      expect(res.status).toBe(400);
    });

    it('aplica el precio y ejecuta FIFO con datos válidos', async () => {
      const wallet = await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet bulk test', 'hardware') RETURNING id`);
      const tx = await pool.query(
        `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id)
         VALUES ('DEPOSIT_CRYPTO', NOW(), 'ETH', 2, 2, $1) RETURNING id`,
        [wallet.rows[0].id]
      );

      const res = await request(app)
        .post('/api/settings/bulk-set-costs')
        .send({ updates: [{ id: tx.rows[0].id, pricePerUnit: 2000 }] });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.updated).toBe(1);
      expect(res.body.fifo.lotsCreated).toBeGreaterThanOrEqual(1);

      const updated = await pool.query('SELECT cost_amount FROM transactions WHERE id = $1', [tx.rows[0].id]);
      expect(Number(updated.rows[0].cost_amount)).toBe(4000);
    });
  });

  describe('GET /notifications', () => {
    it('devuelve un array (posiblemente vacío)', async () => {
      const res = await request(app).get('/api/settings/notifications');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  describe('avisos: descartar y silenciar (#447)', () => {
    const ids = async (q = '') => ((await request(app).get(`/api/settings/notifications${q}`)).body as Array<{ id: string; muted?: boolean; dismissed?: boolean }>);

    it('descartar oculta el aviso hasta que cambia; silenciar oculta su categoría', async () => {
      await pool.query(`INSERT INTO asset_metadata (symbol, name, price_source) VALUES ('SINTNP1', 'Sintético 1', 'unknown')`);
      expect((await ids()).map(n => n.id)).toContain('no-price');

      const dis = await request(app).post('/api/settings/notifications/dismiss').send({ ids: ['no-price'] });
      expect(dis.status).toBe(200);
      expect(dis.body.dismissed).toBe(1);
      expect((await ids()).map(n => n.id)).not.toContain('no-price');
      expect((await ids('?incluir=todas')).find(n => n.id === 'no-price')).toMatchObject({ dismissed: true, muted: false });

      // Otro activo sin precio: el aviso cambia y vuelve a salir.
      await pool.query(`INSERT INTO asset_metadata (symbol, name, price_source) VALUES ('SINTNP2', 'Sintético 2', 'unknown')`);
      expect((await ids()).map(n => n.id)).toContain('no-price');

      await pool.query(`INSERT INTO app_config (key, value) VALUES ('notifications_muted', '["precios"]')
                        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
      expect((await ids()).map(n => n.id)).not.toContain('no-price');
      expect((await ids('?incluir=todas')).find(n => n.id === 'no-price')).toMatchObject({ muted: true });
      await pool.query(`DELETE FROM app_config WHERE key = 'notifications_muted'`);
    });

    it('sin ids descarta todos los visibles; ids no válidos dan 400', async () => {
      const visibles = (await ids()).length;
      const res = await request(app).post('/api/settings/notifications/dismiss').send({});
      expect(res.body.dismissed).toBe(visibles);
      expect(await ids()).toEqual([]);
      for (const body of [{ ids: 'no-price' }, { ids: [1] }, { ids: Array.from({ length: 51 }, (_, i) => `x${i}`) }]) {
        expect((await request(app).post('/api/settings/notifications/dismiss').send(body)).status).toBe(400);
      }
    });
  });

  describe('GET /pending-deposits', () => {
    it('devuelve un array (posiblemente vacío)', async () => {
      const res = await request(app).get('/api/settings/pending-deposits');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
    });

    // La marca deposito_externo decide, no la nota (#721).
    it('lista y avisa del depósito marcado con la nota editada, y no de una manual con la frase', async () => {
      const wallet = (await pool.query(`SELECT id FROM wallets WHERE name = 'Bitvavo'`)).rows[0].id;
      const marcado = (await pool.query(
        `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, notes, deposito_externo)
         VALUES ('DEPOSIT_CRYPTO', '2024-03-01T10:00:00Z', 'SINTA', 1, 1, $1, 'nota cambiada', TRUE) RETURNING id`, [wallet])).rows[0].id;
      const manual = (await pool.query(
        `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, notes, manually_added)
         VALUES ('DEPOSIT_CRYPTO', '2024-03-02T10:00:00Z', 'SINTB', 1, 1, $1, 'Depósito de cripto externo', TRUE) RETURNING id`, [wallet])).rows[0].id;
      // Marcado pero reclasificado a otro tipo: ya no es un depósito sin coste.
      const reclasificado = (await pool.query(
        `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, deposito_externo)
         VALUES ('IGNORED', '2024-03-03T10:00:00Z', 'SINTC', 1, 1, $1, TRUE) RETURNING id`, [wallet])).rows[0].id;
      try {
        const res = await request(app).get('/api/settings/pending-deposits');
        expect(res.body.map((r: { id: string }) => r.id)).toEqual([marcado]);
        const avisos = await request(app).get('/api/settings/notifications');
        expect(avisos.body.find((n: { id: string }) => n.id === 'crypto-deposits')?.count).toBe(1);
      } finally {
        await pool.query('DELETE FROM transactions WHERE id = ANY($1)', [[marcado, manual, reclasificado]]);
      }
    });
  });

  describe('POST /transactions/fix-stale-withdrawals (#374)', () => {
    // Datos sintéticos: dos retiros pendientes importados. Solo el que viene de
    // un «Asset Recovery» (según la fila original del CSV) pasa a pérdida.
    async function retiro(hash: string, original: Record<string, string> | null): Promise<string> {
      const w = (await pool.query(`INSERT INTO wallets (name, type) VALUES ($1, 'exchange') RETURNING id`, [`Mant ${hash}`])).rows[0].id;
      const imp = (await pool.query(
        `INSERT INTO csv_imports (filename, file_hash, row_count, exchange) VALUES ('sint.csv', $1, 1, 'binance') RETURNING id`, [`fh-${hash}`])).rows[0].id;
      const tx = (await pool.query(
        `INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id, destination_pending, import_id)
         VALUES ('WITHDRAW', '2024-05-01T10:00:00Z', 'SINT', 5, 5, $1, TRUE, $2) RETURNING id`, [w, imp])).rows[0].id;
      await pool.query(
        `INSERT INTO raw_transactions (import_id, user_id, time, account, operation, coin, change, remark, row_hash, transaction_id, original_row)
         VALUES ($1, '', '2024-05-01T10:00:00Z', 'Spot', 'WITHDRAW', 'SINT', 5, '', $2, $3, $4::jsonb)`,
        [imp, hash, tx, original ? JSON.stringify(original) : null]);
      return tx;
    }

    it('reclasifica a LOST según la operación original del CSV y deja el resto', async () => {
      const forzado = await retiro('h-recovery', { Time: '24-05-01 10:00:00', Account: 'Spot', Operation: 'Asset Recovery', Coin: 'SINT', Change: '-5', Remark: '' });
      const normal = await retiro('h-normal', { Time: '24-05-01 10:00:00', Account: 'Spot', Operation: 'Withdraw', Coin: 'SINT', Change: '-5', Remark: '' });
      const antiguo = await retiro('h-antiguo', null);

      const res = await request(app).post('/api/settings/transactions/fix-stale-withdrawals');
      expect(res.status).toBe(200);
      expect(res.body.records.map((r: { id: string }) => r.id)).toEqual([forzado]);

      const tipos = (await pool.query(
        `SELECT id, operation_type::text AS t, notes FROM transactions WHERE id = ANY($1)`, [[forzado, normal, antiguo]])).rows;
      const por = Object.fromEntries(tipos.map(r => [r.id, r]));
      expect(por[forzado]).toMatchObject({ t: 'LOST', notes: 'Asset Recovery — activo retirado por Binance' });
      expect(por[normal].t).toBe('WITHDRAW');
      expect(por[antiguo].t).toBe('WITHDRAW');
    });
  });
});
