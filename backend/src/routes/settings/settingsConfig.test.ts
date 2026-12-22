import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Pool } from 'pg';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// settingsConfig.ts no tenía NINGÚN test propio (config/stats). El router se
// importa dinámicamente DESPUÉS de fijar DATABASE_URL (ver el comentario
// detallado en modules/csv/confirmImport.test.ts).
let testDb: TestDatabase;
let pool: Pool;
let app: import('express').Express;

describe('routes/settings — config y stats', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    pool = new Pool({ connectionString: testDb.connectionString });

    const { default: router } = await import('./settingsConfig');
    app = express();
    app.use(express.json());
    app.use('/api/settings', router);
  });

  afterAll(async () => {
    await pool.end();
    if (testDb) await testDb.teardown();
  });

  describe('PUT /config', () => {
    it('rechaza sin key con 400', async () => {
      const res = await request(app).put('/api/settings/config').send({ value: 'x' });
      expect(res.status).toBe(400);
    });

    it('rechaza sin value con 400', async () => {
      const res = await request(app).put('/api/settings/config').send({ key: 'mi_clave' });
      expect(res.status).toBe(400);
    });

    it('acepta key+value y GET /config lo refleja', async () => {
      const put = await request(app).put('/api/settings/config').send({ key: 'mi_clave', value: 'mi_valor' });
      expect(put.status).toBe(200);

      const get = await request(app).get('/api/settings/config');
      expect(get.body.mi_clave).toBe('mi_valor');
    });

    it('acepta un value numérico, guardado como string', async () => {
      await request(app).put('/api/settings/config').send({ key: 'umbral', value: 42 });
      const get = await request(app).get('/api/settings/config');
      expect(get.body.umbral).toBe('42');
    });

    it('un PUT repetido sobre la misma key la actualiza (ON CONFLICT)', async () => {
      await request(app).put('/api/settings/config').send({ key: 'mi_clave', value: 'actualizado' });
      const get = await request(app).get('/api/settings/config');
      expect(get.body.mi_clave).toBe('actualizado');
    });
  });

  describe('PUT /config — comisión de red en traspasos (#532)', () => {
    it('acepta transmision y coste, y rechaza cualquier otro valor', async () => {
      for (const value of ['coste', 'transmision']) {
        expect((await request(app).put('/api/settings/config').send({ key: 'fifo_comision_red_traspaso', value })).status).toBe(200);
      }
      for (const value of ['Coste', 'gasto', '', 1, true]) {
        expect((await request(app).put('/api/settings/config').send({ key: 'fifo_comision_red_traspaso', value })).status).toBe(400);
      }
      const get = await request(app).get('/api/settings/config');
      expect(get.body.fifo_comision_red_traspaso).toBe('transmision');
    });
  });

  describe('PUT /config — parte sin lote con coste 0 (#709)', () => {
    it('solo acepta true y false', async () => {
      for (const value of ['true', 'false']) {
        expect((await request(app).put('/api/settings/config').send({ key: 'fifo_deficit_coste_cero', value })).status).toBe(200);
      }
      for (const value of ['sí', '1', '', 'TRUE', true]) {
        expect((await request(app).put('/api/settings/config').send({ key: 'fifo_deficit_coste_cero', value })).status).toBe(400);
      }
    });
  });

  describe('PUT /config — opciones que recalculan el FIFO (#709)', () => {
    const put = (key: string, value: string) => request(app).put('/api/settings/config').send({ key, value });
    const pendiente = async () => (await pool.query(`SELECT 1 FROM app_config WHERE key = 'fifo_recalculo_pendiente'`)).rows.length === 1;
    const limpiar = () => pool.query(`DELETE FROM app_config WHERE key IN ('fifo_recalculo_pendiente', 'fifo_deficit_coste_cero', 'fifo_comision_red_traspaso')`);
    beforeEach(limpiar);
    afterAll(limpiar);

    it.each([['fifo_deficit_coste_cero', 'false', 'true'], ['fifo_comision_red_traspaso', 'transmision', 'coste']])(
      '%s: deja el recálculo pendiente solo si cambia', async (key, porDefecto, otro) => {
        // Guardar el valor por defecto sin tener ninguno no cambia nada.
        await put(key, porDefecto);
        expect(await pendiente()).toBe(false);
        await put(key, otro);
        expect(await pendiente()).toBe(true);
        await pool.query(`DELETE FROM app_config WHERE key = 'fifo_recalculo_pendiente'`);
        await put(key, otro);
        expect(await pendiente()).toBe(false);
        await put(key, porDefecto);
        expect(await pendiente()).toBe(true);
      });

    it('otras claves no lo marcan', async () => {
      await put('theme', 'light');
      await put('theme', 'dark');
      expect(await pendiente()).toBe(false);
    });
  });

  describe('PUT /config — display_currency (#176)', () => {
    it('acepta EUR y USD y GET /config lo refleja', async () => {
      for (const currency of ['USD', 'EUR']) {
        const put = await request(app).put('/api/settings/config').send({ key: 'display_currency', value: currency });
        expect(put.status).toBe(200);
        const get = await request(app).get('/api/settings/config');
        expect(get.body.display_currency).toBe(currency);
      }
    });

    it('rechaza una moneda no soportada con 400 y no la guarda', async () => {
      for (const value of ['GBP', 'usd', 1, true]) {
        const put = await request(app).put('/api/settings/config').send({ key: 'display_currency', value });
        expect(put.status).toBe(400);
      }
      const get = await request(app).get('/api/settings/config');
      expect(get.body.display_currency).toBe('EUR');
    });
  });

  describe('PUT /config — theme (#197)', () => {
    it('acepta dark, light y system', async () => {
      for (const theme of ['light', 'system', 'dark']) {
        const put = await request(app).put('/api/settings/config').send({ key: 'theme', value: theme });
        expect(put.status).toBe(200);
        const get = await request(app).get('/api/settings/config');
        expect(get.body.theme).toBe(theme);
      }
    });

    it('rechaza otros valores con 400 y no los guarda', async () => {
      for (const value of ['blue', 'Dark', '', 1]) {
        const put = await request(app).put('/api/settings/config').send({ key: 'theme', value });
        expect(put.status).toBe(400);
      }
      const get = await request(app).get('/api/settings/config');
      expect(get.body.theme).toBe('dark');
    });
  });

  describe('PUT /config — preferencias de General (#446)', () => {
    const put = (key: string, value: unknown) => request(app).put('/api/settings/config').send({ key, value });

    it('umbral de polvo: importes de 0 a 1000 con hasta dos decimales', async () => {
      for (const value of ['0', '1', '2.5', '1000']) expect((await put('dust_threshold_eur', value)).status).toBe(200);
      for (const value of ['-1', '1000.01', '1,5', '2.555', 'abc', '', '1e3', 5]) expect((await put('dust_threshold_eur', value)).status).toBe(400);
      expect((await request(app).get('/api/settings/config')).body.dust_threshold_eur).toBe('1000');
    });

    it('columnas de Portfolio (#527): lista JSON de columnas conocidas sin repetir', async () => {
      for (const value of ['[]', '["coste","resultado"]', '["ingresos","maximo90"]']) expect((await put('portfolio_columnas', value)).status).toBe(200);
      for (const value of ['["otra"]', '["coste","coste"]', 'coste', '{}', '']) expect((await put('portfolio_columnas', value)).status).toBe(400);
    });

    it('metas de inversión (#520): lista JSON validada que se guarda tal cual', async () => {
      const metas = JSON.stringify([{ id: 'meta-0001', nombre: 'Cartera', tipo: 'valor', objetivo: 10000, moneda: 'EUR' }]);
      expect((await put('metas', metas)).status).toBe(200);
      expect((await request(app).get('/api/settings/config')).body.metas).toBe(metas);
      for (const value of ['[{"id":"meta-0001","nombre":"x","tipo":"valor","objetivo":-1,"moneda":"EUR"}]', '{}', 'metas', 3]) {
        expect((await put('metas', value)).status).toBe(400);
      }
      expect((await put('metas', '[]')).status).toBe(200);
    });

    it('diseño del Dashboard (#521): orden, ocultos y contraídos validados', async () => {
      const diseno = JSON.stringify({ orden: ['fiscal', 'metas'], ocultos: ['ingresos'], contraidos: [] });
      expect((await put('dashboard_diseno', diseno)).status).toBe(200);
      expect((await request(app).get('/api/settings/config')).body.dashboard_diseno).toBe(diseno);
      for (const value of ['{"orden":["otro"],"ocultos":[],"contraidos":[]}', '[]', 'x', 1]) expect((await put('dashboard_diseno', value)).status).toBe(400);
    });

    it('columnas del Historial (#554): lista JSON de columnas conocidas sin repetir', async () => {
      for (const value of ['[]', '["cantidad","wallet"]', '["valor","fee","wallet","cantidad"]']) expect((await put('historial_columnas', value)).status).toBe(200);
      for (const value of ['["fecha"]', '["fee","fee"]', 'fee', '{"fee":1}', '', 1]) expect((await put('historial_columnas', value)).status).toBe(400);
      expect((await request(app).get('/api/settings/config')).body.historial_columnas).toBe('["valor","fee","wallet","cantidad"]');
    });

    it('densidad del Historial (#552): cómoda o compacta', async () => {
      for (const value of ['comoda', 'compacta']) expect((await put('historial_densidad', value)).status).toBe(200);
      for (const value of ['Compacta', 'densa', '', 1]) expect((await put('historial_densidad', value)).status).toBe(400);
      expect((await request(app).get('/api/settings/config')).body.historial_densidad).toBe('compacta');
    });

    it('marcas del gráfico del detalle (#528): puntos o banderas arriba o abajo', async () => {
      for (const value of ['puntos', 'banderas-arriba', 'banderas-abajo']) expect((await put('grafico_marcas', value)).status).toBe(200);
      for (const value of ['banderas', 'PUNTOS', '', 1]) expect((await put('grafico_marcas', value)).status).toBe(400);
      expect((await request(app).get('/api/settings/config')).body.grafico_marcas).toBe('banderas-abajo');
    });

    it('wallets en «Otras» (#526): porcentaje entero de 0 a 20', async () => {
      for (const value of ['0', '2', '20']) expect((await put('wallets_otras_pct', value)).status).toBe(200);
      for (const value of ['21', '2.5', '-1', 'abc', '', 2]) expect((await put('wallets_otras_pct', value)).status).toBe(400);
      expect((await request(app).get('/api/settings/config')).body.wallets_otras_pct).toBe('20');
    });

    it('aviso de concentración (#525): porcentaje entero de 10 a 100', async () => {
      for (const value of ['10', '40', '100']) expect((await put('concentracion_aviso_pct', value)).status).toBe(200);
      for (const value of ['9', '101', '40.5', 'abc', '', 40]) expect((await put('concentracion_aviso_pct', value)).status).toBe(400);
      expect((await request(app).get('/api/settings/config')).body.concentracion_aviso_pct).toBe('100');
    });

    it('privacidad al abrir: solo true o false', async () => {
      for (const value of ['true', 'false']) expect((await put('privacy_on_start', value)).status).toBe(200);
      for (const value of ['yes', '1', '', true]) expect((await put('privacy_on_start', value)).status).toBe(400);
      expect((await request(app).get('/api/settings/config')).body.privacy_on_start).toBe('false');
    });

    it('página de inicio: solo las de la lista blanca', async () => {
      for (const value of ['/portfolio', '/fiscal', '/history', '/']) expect((await put('start_page', value)).status).toBe(200);
      for (const value of ['/settings', 'https://ejemplo.invalid', '//evil', '/history?x=1', '']) expect((await put('start_page', value)).status).toBe(400);
      expect((await request(app).get('/api/settings/config')).body.start_page).toBe('/');
    });
  });

  describe('PUT /config — avisos (#447)', () => {
    const put = (key: string, value: unknown) => request(app).put('/api/settings/config').send({ key, value });

    it('categorías silenciadas: lista JSON de categorías conocidas', async () => {
      for (const value of ['["precios","fiscal"]', '[]']) expect((await put('notifications_muted', value)).status).toBe(200);
      for (const value of ['["otra"]', '["fiscal","fiscal"]', 'fiscal', '{}']) expect((await put('notifications_muted', value)).status).toBe(400);
    });

    it('los descartes solo se escriben con su propia API', async () => {
      expect((await put('notifications_dismissed', '{}')).status).toBe(400);
    });

    it('los tipos IRPF ya no se escriben aquí, sino por ejercicio (#452)', async () => {
      expect((await put('irpf_tramos_tipos', '[19,21,23,27,30]')).status).toBe(400);
    });

    it('la marca de recálculo pendiente no se escribe desde fuera (#712)', async () => {
      expect((await put('fifo_recalculo_pendiente', 'true')).status).toBe(400);
    });
  });

  describe('GET /stats', () => {
    it('devuelve los 6 contadores y la salud de la base (#454)', async () => {
      const res = await request(app).get('/api/settings/stats');
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(
        ['assets', 'dbSizeBytes', 'fifoLots', 'imports', 'lastBackupAt', 'lastFifoAt', 'lastImportAt', 'priceCache', 'transactions', 'wallets'].sort()
      );
      expect(typeof res.body.transactions).toBe('number');
      expect(res.body.dbSizeBytes).toBeGreaterThan(0);
    });
  });
});
