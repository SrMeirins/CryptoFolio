import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

let testDb: TestDatabase;
let pool: typeof import('./client')['pool'];
let runMigrations: typeof import('./run-migrations')['runMigrations'];

beforeAll(async () => {
  // createTestDatabase() ya aplica schema.sql al crear la BD de test — esto
  // simula exactamente el escenario de Docker: el esquema existe desde
  // docker-entrypoint-initdb.d, pero runMigrations() nunca ha corrido ahí.
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  ({ pool } = await import('./client'));
  ({ runMigrations } = await import('./run-migrations'));
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

describe('runMigrations — arranque contra un esquema ya existente (simula Docker)', () => {
  it('no reaplica schema.sql (que no es idempotente) y registra el schema base sin error', async () => {
    await expect(runMigrations()).resolves.not.toThrow();

    const { rows } = await pool.query('SELECT version FROM schema_migrations ORDER BY version');
    const versions = rows.map((r: { version: string }) => r.version);

    // El historial pre-lanzamiento (002-024) se squasheó en schema.sql — ver
    // db/migrations/README.md. Las migraciones posteriores son idempotentes:
    // sobre un esquema recién aplicado (caso Docker, que ya incluye sus
    // tablas) se aplican sin error y quedan registradas.
    expect(versions).toEqual(['000_schema_base', '001_price_close_madrid', '002_ocbs_deposits_as_deposit_fiat', '003_fifo_lots_usd_per_eur', '004_asset_icons', '005_lost_gift_not_pending', '006_asset_disabled_pairs', '007_fiscal_year_madrid', '008_fiscal_declaraciones', '009_retiro_direccion', '010_cobertura_revisiones', '011_sync_log_error', '012_fuentes_respaldo', '013_transacciones_editadas', '014_fifo_shortfalls', '015_cierres_por_zona', '016_filas_originales', '017_comision_incluida', '018_origen_logos', '019_escalas_ahorro', '020_copias_previas', '021_declaracion_revision', '022_comisiones_ordenes_binance', '023_precio_momento', '024_zona_horaria_importaciones', '025_lote_origen', '026_custodia_wallets', '027_plan_ventas', '028_colores_marca', '029_alertas', '030_claves_servicio', '031_importacion_retiradas', '032_retirar_price_eur', '033_retiradas_manuales_pendientes', '034_indices_busquedas', '035_fifo_sin_precio', '036_perdidas_no_computables', '037_reclasificar_perdidas_no_computables', '038_deficit_fiscal', '039_wallets_nombre_sin_caja', '040_deposito_externo', '041_indices_claves_foraneas', '042_origen_copia_previa', '043_recalculo_margen_sin_lotes', '044_version_transacciones', '045_version_lotes']);
  });

  it('correr runMigrations() una segunda vez es un no-op seguro (idempotencia real)', async () => {
    const before = await pool.query('SELECT COUNT(*) FROM schema_migrations');

    await expect(runMigrations()).resolves.not.toThrow();

    const after = await pool.query('SELECT COUNT(*) FROM schema_migrations');
    expect(after.rows[0].count).toBe(before.rows[0].count);
  });
});
