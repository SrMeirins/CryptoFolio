import { systemTimezoneEnv } from './system-timezone';

export interface BackendEnvOptions {
  databaseUrl: string;
  port: number;
  detectedTimezone: string | undefined;
  walletSyncEncryptionKey?: string;
  autoBackupDir?: string;
}

/**
 * Entorno del proceso del backend de escritorio. `TZ=UTC` fija la zona del
 * proceso (#728): el backend no debe heredar la del sistema, porque las fechas
 * de negocio usan APP_TIMEZONE (#388) y la zona local desplazaba las columnas DATE.
 */
export function backendEnv(base: NodeJS.ProcessEnv, o: BackendEnvOptions): NodeJS.ProcessEnv {
  return {
    ...base,
    TZ: 'UTC',
    DATABASE_URL: o.databaseUrl,
    BACKEND_PORT: String(o.port),
    NODE_ENV: 'production',
    ELECTRON_MODE: 'true',
    // El backend solo escucha en localhost: nunca en 0.0.0.0
    BACKEND_HOST: '127.0.0.1',
    // Zona horaria del sistema (#388), salvo que ya venga definida.
    ...systemTimezoneEnv(base, o.detectedTimezone),
    ...(o.walletSyncEncryptionKey ? { WALLET_SYNC_ENCRYPTION_KEY: o.walletSyncEncryptionKey } : {}),
    ...(o.autoBackupDir ? { AUTO_BACKUP_DIR: o.autoBackupDir } : {}),
  };
}
