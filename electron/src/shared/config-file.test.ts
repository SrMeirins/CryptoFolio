import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { ConfigFileCorruptError, cleanStaleTempFiles, readJsonFile, writeJsonFileAtomic, type ConfigFs } from './config-file';

describe('config-file', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-config-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('escribe con temporal, fsync y rename, con modo 0o600 y sin dejar temporales', () => {
    const target = path.join(dir, 'a.json');
    const calls: string[] = [];
    const spy: ConfigFs = {
      ...fs,
      openSync: (p, f, m) => { calls.push('open'); return fs.openSync(p, f, m); },
      writeSync: (fd, d) => { calls.push('write'); return fs.writeSync(fd, d); },
      fsyncSync: (fd) => { calls.push('fsync'); fs.fsyncSync(fd); },
      closeSync: (fd) => { calls.push('close'); fs.closeSync(fd); },
      renameSync: (a, b) => { calls.push(`rename:${path.basename(b)}`); fs.renameSync(a, b); },
    };
    writeJsonFileAtomic(target, { x: 1 }, spy);
    expect(calls).toEqual(['open', 'write', 'fsync', 'close', 'rename:a.json']);
    expect(fs.statSync(target).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual(['a.json']);
  });

  it('una escritura interrumpida no toca el destino y limpia el temporal', () => {
    const target = path.join(dir, 'a.json');
    fs.writeFileSync(target, '{"x":1}');
    const failing: ConfigFs = {
      ...fs,
      writeSync: (fd, d) => { fs.writeSync(fd, d.slice(0, 3)); throw new Error('disco lleno'); },
    };
    expect(() => writeJsonFileAtomic(target, { x: 2 }, failing)).toThrow('disco lleno');
    expect(fs.readFileSync(target, 'utf8')).toBe('{"x":1}');
    expect(fs.readdirSync(dir)).toEqual(['a.json']);
  });

  it('borra los temporales residuales de ese fichero y no toca otros', () => {
    const target = path.join(dir, 'a.json');
    fs.writeFileSync(path.join(dir, '.a.json.999.tmp'), 'x');
    fs.writeFileSync(path.join(dir, '.otro.json.1.tmp'), 'x');
    fs.writeFileSync(target, '{}');
    cleanStaleTempFiles(target);
    expect(fs.readdirSync(dir).sort()).toEqual(['.otro.json.1.tmp', 'a.json']);
  });

  it('un JSON corrupto da un error con la ruta y la acción recomendada', () => {
    const target = path.join(dir, 'b.json');
    fs.writeFileSync(target, '{"x":');
    try {
      readJsonFile(target);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigFileCorruptError);
      expect((e as Error).message).toContain(target);
      expect((e as Error).message).toContain('copia de seguridad');
    }
  });

  it('el error no filtra fragmentos del contenido (secreto ficticio)', () => {
    const secret = 'SECRETO-FICTICIO-abc123XYZ';
    const target = path.join(dir, 'c.json');
    fs.writeFileSync(target, `{"password": "${secret}" "port": 1}`);
    try {
      readJsonFile(target);
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain(secret);
      expect((e as Error).message).not.toContain('password');
      expect((e as Error).message).toContain('JSON no válido');
    }
  });

  it('rechaza un JSON válido que no es un objeto', () => {
    const target = path.join(dir, 'd.json');
    fs.writeFileSync(target, 'null');
    expect(() => readJsonFile(target)).toThrow(ConfigFileCorruptError);
  });
});
