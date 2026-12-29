import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { SecretsManager, SecretsFileMissingError } from './secrets-manager';
import { loadSecretsWithRecovery, NEW_KEY_CONSEQUENCES } from './secrets-recovery';

describe('loadSecretsWithRecovery', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-rec-'));
    file = path.join(dir, 'electron-secrets.json');
  });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const mgr = () => new SecretsManager(dir, { databaseExists: true });

  it('cerrar (opción por defecto): relanza el error y no crea clave', async () => {
    const prompts = { offerNewKey: vi.fn(async () => false), confirmNewKey: vi.fn(async () => true) };
    await expect(loadSecretsWithRecovery(mgr(), prompts)).rejects.toThrow(SecretsFileMissingError);
    expect(prompts.offerNewKey).toHaveBeenCalledWith(file);
    expect(prompts.confirmNewKey).not.toHaveBeenCalled();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('pide clave nueva pero cancela la segunda confirmación: no crea clave', async () => {
    const prompts = { offerNewKey: async () => true, confirmNewKey: async () => false };
    await expect(loadSecretsWithRecovery(mgr(), prompts)).rejects.toThrow(SecretsFileMissingError);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('con las dos confirmaciones genera una clave válida de 32 bytes', async () => {
    const m = mgr();
    await loadSecretsWithRecovery(m, { offerNewKey: async () => true, confirmNewKey: async () => true });
    expect(Buffer.from(m.walletSyncEncryptionKey, 'base64').length).toBe(32);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('con el fichero presente no pregunta nada', async () => {
    new SecretsManager(dir).loadOrCreate();
    const prompts = { offerNewKey: vi.fn(async () => true), confirmNewKey: vi.fn(async () => true) };
    await loadSecretsWithRecovery(mgr(), prompts);
    expect(prompts.offerNewKey).not.toHaveBeenCalled();
  });

  it('un JSON corrupto no ofrece clave nueva', async () => {
    fs.writeFileSync(file, '{');
    const prompts = { offerNewKey: vi.fn(async () => true), confirmNewKey: vi.fn(async () => true) };
    await expect(loadSecretsWithRecovery(mgr(), prompts)).rejects.toThrow('JSON no válido');
    expect(prompts.offerNewKey).not.toHaveBeenCalled();
    expect(fs.readFileSync(file, 'utf8')).toBe('{');
  });

  it('el texto de confirmación aclara qué se pierde y qué no', () => {
    expect(NEW_KEY_CONSEQUENCES).toContain('dejarán de poder leerse');
    expect(NEW_KEY_CONSEQUENCES).toContain('no se pierden');
  });
});
