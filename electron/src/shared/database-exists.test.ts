import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { databaseExists, clusterExists } from './database-exists';

describe('databaseExists', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-dbx-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('false en un userData vacío', () => {
    expect(databaseExists(dir)).toBe(false);
    expect(clusterExists(dir)).toBe(false);
  });

  it('true con un clúster creado (PG_VERSION)', () => {
    fs.mkdirSync(path.join(dir, 'pgdata'));
    fs.writeFileSync(path.join(dir, 'pgdata', 'PG_VERSION'), '17');
    expect(databaseExists(dir)).toBe(true);
    expect(clusterExists(dir)).toBe(true);
  });

  it('un pgdata a medias (sin PG_VERSION) no cuenta', () => {
    fs.mkdirSync(path.join(dir, 'pgdata'));
    expect(databaseExists(dir)).toBe(false);
  });

  it('true con copias automáticas, false con la carpeta vacía', () => {
    fs.mkdirSync(path.join(dir, 'backups', 'app'), { recursive: true });
    expect(databaseExists(dir)).toBe(false);
    fs.writeFileSync(path.join(dir, 'backups', 'app', 'copia.bak'), 'x');
    expect(databaseExists(dir)).toBe(true);
    expect(clusterExists(dir)).toBe(false);
  });
});
