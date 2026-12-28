import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { ConfigFileCorruptError, readJsonFile, writeJsonFileAtomic, type ConfigFs } from './config-file';

describe('config-file', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-config-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it('escribe vía temporal y rename, con modo 0o600 y sin dejar temporales', () => {
    const target = path.join(dir, 'a.json');
    const calls: string[] = [];
    const spy: ConfigFs = {
      readFileSync: fs.readFileSync,
      writeFileSync: (p, d, o) => { calls.push(`write:${path.basename(p)}`); fs.writeFileSync(p, d, o); },
      renameSync: (a, b) => { calls.push(`rename:${path.basename(a)}>${path.basename(b)}`); fs.renameSync(a, b); },
      unlinkSync: fs.unlinkSync,
    };
    writeJsonFileAtomic(target, { x: 1 }, spy);
    expect(calls[0]).toMatch(/^write:\..*\.tmp$/);
    expect(calls[1]).toMatch(/^rename:\..*\.tmp>a\.json$/);
    expect(fs.statSync(target).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(dir)).toEqual(['a.json']);
  });

  it('una escritura interrumpida no toca el destino y limpia el temporal', () => {
    const target = path.join(dir, 'a.json');
    fs.writeFileSync(target, '{"x":1}');
    const failing: ConfigFs = {
      readFileSync: fs.readFileSync,
      writeFileSync: (p, d) => { fs.writeFileSync(p, d.slice(0, 3)); throw new Error('disco lleno'); },
      renameSync: fs.renameSync,
      unlinkSync: fs.unlinkSync,
    };
    expect(() => writeJsonFileAtomic(target, { x: 2 }, failing)).toThrow('disco lleno');
    expect(fs.readFileSync(target, 'utf8')).toBe('{"x":1}');
    expect(fs.readdirSync(dir)).toEqual(['a.json']);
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

  it('rechaza un JSON válido que no es un objeto', () => {
    const target = path.join(dir, 'c.json');
    fs.writeFileSync(target, 'null');
    expect(() => readJsonFile(target)).toThrow(ConfigFileCorruptError);
  });
});
