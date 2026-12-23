import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { randomBytes } from 'crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, TestDatabase } from '../test/setup-test-db';

// Copia previa a migrar y bloqueo por esquema más nuevo (#729), en modo escritorio.

let testDb: TestDatabase;
let pool: typeof import('./client')['pool'];
let runMigrations: typeof import('./run-migrations')['runMigrations'];
let EsquemaMasNuevoError: typeof import('./run-migrations')['EsquemaMasNuevoError'];
let copiaPreviaMigracion: typeof import('../modules/backup/copiaPreviaMigracion')['copiaPreviaMigracion'];
let CopiaPreviaMigracionError: typeof import('../modules/backup/copiaPreviaMigracion')['CopiaPreviaMigracionError'];
let dir: string;

const versionesEnDisco = async () => (await fs.readdir(path.join(__dirname, 'migrations'))).filter(f => f.endsWith('.sql')).map(f => f.slice(0, -4)).sort();
const ficheros = async () => (await fs.readdir(dir).catch(() => [])).filter(n => n.endsWith('.json'));
const copias = async () => (await ficheros()).filter(n => n.startsWith('cryptofolio-previa-'));
const cambiarDatos = (n: number) => pool.query(`INSERT INTO app_config (key, value) VALUES ('prueba_729', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [String(n)]);
const aplicadas = async () => (await pool.query('SELECT version FROM schema_migrations')).rows.length;

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  ({ pool } = await import('./client'));
  ({ runMigrations, EsquemaMasNuevoError } = await import('./run-migrations'));
  ({ copiaPreviaMigracion, CopiaPreviaMigracionError } = await import('../modules/backup/copiaPreviaMigracion'));
}, 30000);

afterAll(async () => {
  await pool.end();
  await testDb.teardown();
});

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cf-migra-'));
  process.env.AUTO_BACKUP_DIR = dir;
  process.env.WALLET_SYNC_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  // Una base de la versión anterior: esquema completo y las migraciones hasta la 030 registradas.
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())');
  await pool.query('DELETE FROM schema_migrations');
  const todas = await versionesEnDisco();
  await pool.query(`INSERT INTO schema_migrations (version) SELECT unnest($1::text[])`, [['000_schema_base', ...todas.filter(v => v <= '030')]]);
});

afterEach(async () => {
  delete process.env.AUTO_BACKUP_DIR;
  delete process.env.WALLET_SYNC_ENCRYPTION_KEY;
  await fs.rm(dir, { recursive: true, force: true });
});

const opciones = () => ({ bloquearEsquemaMasNuevo: true, antesDeMigrar: async () => { await copiaPreviaMigracion(); } });

describe('copia previa a migrar', () => {
  it('con migraciones pendientes crea la copia antes de aplicar ninguna', async () => {
    const antes = await aplicadas();
    let copiasAlMigrar = -1;
    let aplicadasAlMigrar = -1;
    await runMigrations({
      bloquearEsquemaMasNuevo: true,
      antesDeMigrar: async () => {
        await copiaPreviaMigracion();
        copiasAlMigrar = (await copias()).length;
        aplicadasAlMigrar = await aplicadas();
      },
    });
    expect(copiasAlMigrar).toBe(1);
    expect(aplicadasAlMigrar).toBe(antes);
    expect(await aplicadas()).toBeGreaterThan(antes);
    // La copia va cifrada: nunca en claro.
    const contenido = await fs.readFile(path.join(dir, (await copias())[0]), 'utf8');
    expect(contenido).not.toContain('"transactions"');
  });

  it('sin migraciones pendientes no crea ninguna copia', async () => {
    await runMigrations(opciones());
    const tras = (await copias()).length;
    await runMigrations(opciones());
    expect((await copias()).length).toBe(tras);
  });

  it('si la copia falla no se aplica ninguna migración', async () => {
    const fichero = path.join(dir, 'es-un-fichero');
    await fs.writeFile(fichero, '');
    process.env.AUTO_BACKUP_DIR = fichero; // no se puede crear una carpeta dentro de un fichero
    const antes = await aplicadas();
    await expect(runMigrations(opciones())).rejects.toBeInstanceOf(CopiaPreviaMigracionError);
    expect(await aplicadas()).toBe(antes);
  });

  it('sin carpeta de copias avisa y migra igualmente', async () => {
    delete process.env.AUTO_BACKUP_DIR;
    await expect(copiaPreviaMigracion()).resolves.toEqual({ estado: 'no-disponible' });
  });
});

describe('la copia previa no estropea las automáticas', () => {
  it('no rota las automáticas aunque el límite sea 1, y no cuenta para él', async () => {
    const { autoBackupName } = await import('../modules/backup/autoBackupStore');
    await pool.query(`INSERT INTO app_config (key, value) VALUES ('auto_backup_keep', '1') ON CONFLICT (key) DO UPDATE SET value = '1'`);
    const autos = [1, 2, 3].map(d => autoBackupName(new Date(`2026-01-0${d}T10:00:00Z`)));
    for (const a of autos) await fs.writeFile(path.join(dir, a), '{}');
    await copiaPreviaMigracion();
    expect((await ficheros()).filter(n => n.startsWith('cryptofolio-auto-')).sort()).toEqual(autos);
    expect(await copias()).toHaveLength(1);
  });

  it('se hace aunque las copias automáticas estén desactivadas en Ajustes', async () => {
    await pool.query(`INSERT INTO app_config (key, value) VALUES ('auto_backup_enabled', 'false') ON CONFLICT (key) DO UPDATE SET value = 'false'`);
    await expect(copiaPreviaMigracion()).resolves.toMatchObject({ estado: 'hecha' });
    await pool.query(`DELETE FROM app_config WHERE key IN ('auto_backup_enabled', 'auto_backup_keep')`);
  });

  it('conserva solo las 3 previas más recientes', async () => {
    const nombres: string[] = [];
    for (let i = 1; i <= 5; i++) {
      await cambiarDatos(i);
      const r = await copiaPreviaMigracion(new Date(`2026-02-0${i}T10:00:00Z`));
      nombres.push((r as { nombre: string }).nombre);
    }
    expect((await copias()).sort()).toEqual(nombres.slice(2).sort());
  });

  it('si la base no ha cambiado desde la última previa, la reutiliza', async () => {
    await cambiarDatos(1);
    const a = await copiaPreviaMigracion(new Date('2026-03-01T10:00:00Z'));
    const b = await copiaPreviaMigracion(new Date('2026-03-02T10:00:00Z'));
    expect(a.estado).toBe('hecha');
    expect(b).toEqual({ estado: 'reutilizada', nombre: (a as { nombre: string }).nombre });
    expect(await copias()).toHaveLength(1);
    await cambiarDatos(2);
    expect((await copiaPreviaMigracion(new Date('2026-03-03T10:00:00Z'))).estado).toBe('hecha');
    expect(await copias()).toHaveLength(2);
  });

  it('la copia previa va cifrada, no en claro', async () => {
    await copiaPreviaMigracion();
    const contenido = await fs.readFile(path.join(dir, (await copias())[0]), 'utf8');
    expect(contenido).not.toContain('app_config');
  });
});

describe('esquema más nuevo que la app', () => {
  it('bloquea el arranque sin tocar la base ni hacer copia', async () => {
    await pool.query(`INSERT INTO schema_migrations (version) VALUES ('999_de_una_version_futura')`);
    const antes = await aplicadas();
    const error = await runMigrations(opciones()).catch(e => e);
    expect(error).toBeInstanceOf(EsquemaMasNuevoError);
    expect(error.desconocidas).toEqual(['999_de_una_version_futura']);
    expect(error.message).toMatch(/versión más nueva/);
    expect(await aplicadas()).toBe(antes);
    expect(await copias()).toHaveLength(0);
  });

  it('sin la opción (Docker) no bloquea', async () => {
    await pool.query(`INSERT INTO schema_migrations (version) VALUES ('999_de_una_version_futura')`);
    await expect(runMigrations()).resolves.toBeUndefined();
  });
});

describe('al final: bases especiales', () => {
  // Último: borra tablas y no se restablecen (la base de test se destruye al terminar).
  it('una base con columnas posteriores ausentes (036 y 038) sale completa y se restaura', async () => {
    const { openBackup } = await import('../modules/backup/backupEnvelope');
    const { replaceData } = await import('../modules/backup/backupRestore');
    const { machineKey } = await import('../modules/backup/backupCrypto');
    const w = await pool.query(`INSERT INTO wallets (name, type) VALUES ('Wallet previa 729', 'hardware') RETURNING id`);
    await pool.query(`INSERT INTO transactions (operation_type, timestamp, asset, amount, amount_net, wallet_id) VALUES ('BUY', NOW(), 'BTC', 2, 2, $1)`, [w.rows[0].id]);
    await pool.query('ALTER TABLE transactions DROP COLUMN perdida_justificada');
    await pool.query('ALTER TABLE fifo_lots DROP COLUMN por_deficit');

    const r = await copiaPreviaMigracion();
    expect(r.estado).toBe('hecha');
    const raw = JSON.parse(await fs.readFile(path.join(dir, (r as { nombre: string }).nombre), 'utf8'));
    const abierta = await openBackup(raw, { machineKey: machineKey() });
    expect(abierta.counts.transactions).toBe(1);
    expect(abierta.counts.wallets).toBeGreaterThanOrEqual(1);
    expect(abierta.data.transactions[0]).not.toHaveProperty('perdida_justificada');

    // Tras migrar (columnas de vuelta), la copia se puede restaurar.
    await pool.query('ALTER TABLE transactions ADD COLUMN perdida_justificada BOOLEAN NOT NULL DEFAULT FALSE');
    await pool.query('ALTER TABLE fifo_lots ADD COLUMN por_deficit BOOLEAN NOT NULL DEFAULT FALSE');
    await pool.query('DELETE FROM fifo_lot_consumptions');
    await pool.query('DELETE FROM fifo_lots');
    await pool.query('DELETE FROM transactions');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await replaceData(client, abierta.data, abierta.schema);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const { rows } = await pool.query(`SELECT asset, amount::text AS amount, perdida_justificada FROM transactions`);
    expect(rows).toEqual([{ asset: 'BTC', amount: '2.000000000000000000', perdida_justificada: false }]);
  });

  it('copia una base anterior aunque le falten tablas añadidas después', async () => {
    await pool.query('DROP TABLE IF EXISTS alertas CASCADE');
    await pool.query('DROP TABLE IF EXISTS irpf_escalas CASCADE');
    const r = await copiaPreviaMigracion();
    expect(r.estado).toBe('hecha');
    expect(await copias()).toHaveLength(1);
  });

  it('en una base recién creada (sin datos anteriores) no hace copia', async () => {
    const hook = vi.fn(async () => {});
    const vacia = await createTestDatabase({ esquema: false });
    const url = process.env.DATABASE_URL;
    try {
      // Mismo planificador contra la base vacía: se usa vía un módulo aislado.
      vi.resetModules();
      process.env.DATABASE_URL = vacia.connectionString;
      const aislado = await import('./run-migrations');
      await aislado.runMigrations({ antesDeMigrar: hook });
      expect(hook).not.toHaveBeenCalled();
      expect(await copias()).toHaveLength(0);
      const clientAislado = await import('./client');
      await clientAislado.pool.end();
    } finally {
      process.env.DATABASE_URL = url;
      await vacia.teardown();
    }
  });
});
