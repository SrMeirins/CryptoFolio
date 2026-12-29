import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { loadOrCreateDbConfig, DbConfigMissingError } from './db-config';
import { ConfigFileCorruptError } from './config-file';

describe('loadOrCreateDbConfig', () => {
  let dir: string;
  let file: string;
  const port = async () => 5555;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-dbcfg-'));
    file = path.join(dir, 'electron-db.json');
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('primer arranque (sin clúster): crea contraseña y fichero 0o600', async () => {
    const cfg = await loadOrCreateDbConfig(file, false, port);
    expect(cfg.password).toMatch(/^[0-9a-f]{48}$/);
    expect(cfg.port).toBe(5555);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('reutiliza la contraseña y refresca el puerto', async () => {
    fs.writeFileSync(file, JSON.stringify({ password: 'pw-ficticia', port: 1 }));
    const cfg = await loadOrCreateDbConfig(file, true, port);
    expect(cfg).toEqual({ password: 'pw-ficticia', port: 5555 });
  });

  it('fichero ausente con clúster: error con la ruta y no escribe nada', async () => {
    await expect(loadOrCreateDbConfig(file, true, port)).rejects.toThrow(DbConfigMissingError);
    await expect(loadOrCreateDbConfig(file, true, port)).rejects.toThrow(file);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('JSON corrupto: error con la ruta y no se sobrescribe', async () => {
    fs.writeFileSync(file, '{"password": "pw-ficticia"');
    await expect(loadOrCreateDbConfig(file, true, port)).rejects.toThrow(ConfigFileCorruptError);
    expect(fs.readFileSync(file, 'utf8')).toBe('{"password": "pw-ficticia"');
  });

  it('sin password: error y no se sobrescribe', async () => {
    fs.writeFileSync(file, '{"port": 1}');
    await expect(loadOrCreateDbConfig(file, true, port)).rejects.toThrow(ConfigFileCorruptError);
    expect(fs.readFileSync(file, 'utf8')).toBe('{"port": 1}');
  });
});
