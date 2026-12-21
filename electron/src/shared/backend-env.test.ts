import { describe, expect, it } from 'vitest';
import { backendEnv } from './backend-env';

const base = { databaseUrl: 'postgres://x', port: 4000, detectedTimezone: 'Europe/Madrid' };

describe('backendEnv (#728)', () => {
  it('fuerza TZ=UTC aunque el sistema o el entorno traigan otra zona', () => {
    expect(backendEnv({ TZ: 'Europe/Madrid' }, base).TZ).toBe('UTC');
    expect(backendEnv({}, base).TZ).toBe('UTC');
  });

  it('la zona del sistema va a APP_TIMEZONE, no a TZ', () => {
    const env = backendEnv({}, base);
    expect(env.APP_TIMEZONE).toBe('Europe/Madrid');
    expect(env.TZ).toBe('UTC');
  });

  it('respeta un APP_TIMEZONE ya definido', () => {
    expect(backendEnv({ APP_TIMEZONE: 'Atlantic/Canary' }, base).APP_TIMEZONE).toBe('Atlantic/Canary');
  });

  it('escucha solo en localhost y en modo producción', () => {
    const env = backendEnv({}, base);
    expect(env).toMatchObject({ BACKEND_HOST: '127.0.0.1', BACKEND_PORT: '4000', NODE_ENV: 'production', ELECTRON_MODE: 'true' });
  });

  it('incluye la clave y la carpeta de copias solo si existen', () => {
    expect(backendEnv({}, base)).not.toHaveProperty('WALLET_SYNC_ENCRYPTION_KEY');
    const env = backendEnv({}, { ...base, walletSyncEncryptionKey: 'k', autoBackupDir: '/b' });
    expect(env).toMatchObject({ WALLET_SYNC_ENCRYPTION_KEY: 'k', AUTO_BACKUP_DIR: '/b' });
  });
});
