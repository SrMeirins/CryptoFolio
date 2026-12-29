import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { ConfigFileCorruptError, cleanStaleTempFiles, readJsonFile, writeJsonFileAtomic, type ConfigFs } from './shared/config-file';

const CONFIG_FILE = 'electron-secrets.json';

interface SecretsConfig {
  // Clave maestra AES-256 (32 bytes en base64) que cifra las API keys de
  // proveedores on-chain guardadas en BD (network_api_keys). Sin ella, el
  // backend rechaza cualquier operación de cifrado/descifrado — ver
  // backend/src/modules/walletSync/apiKeyCrypto.ts:loadMasterKey().
  // En Docker la genera scripts/dev-env.sh o la fija el usuario en .env; en
  // Electron no hay ningún .env que el usuario final pueda editar, así que
  // se genera una vez y se persiste (mismo patrón que el password de
  // Postgres en postgres-manager.ts).
  walletSyncEncryptionKey: string;
}

export class SecretsFileMissingError extends Error {
  constructor(readonly filePath: string) {
    super(
      `Falta el fichero de claves (${filePath}), pero ya existen datos de la aplicación.\n` +
      'CryptoFolio no ha creado una clave nueva: con ella no podría descifrar las claves de ' +
      'servicio guardadas ni las copias cifradas con la clave anterior.\n' +
      'Qué hacer: cierra la aplicación, restaura electron-secrets.json desde una copia de ' +
      'seguridad y vuelve a abrirla.',
    );
    this.name = 'SecretsFileMissingError';
  }
}

export interface SecretsManagerOptions {
  /** ¿Existe ya una base de datos de la app? Si sí, no se regenera una clave perdida. */
  databaseExists?: boolean;
  fs?: ConfigFs & { existsSync(p: string): boolean };
}

/** La clave debe decodificar a 32 bytes (AES-256), igual que `loadMasterKey()` del backend. */
function isValidKey(b64: unknown): b64 is string {
  return typeof b64 === 'string' && Buffer.from(b64, 'base64').length === 32;
}

/**
 * Recibe el directorio de datos de usuario en vez de llamar a
 * `app.getPath('userData')` internamente — permite testear la lógica de
 * generación/persistencia con un directorio temporal real, sin depender del
 * runtime de Electron (que no está disponible en el test runner).
 */
export class SecretsManager {
  private readonly configPath: string;
  private config!: SecretsConfig;

  private readonly databaseExists: boolean;
  private readonly fsImpl: NonNullable<SecretsManagerOptions['fs']>;

  constructor(userDataDir: string, options: SecretsManagerOptions = {}) {
    this.databaseExists = options.databaseExists ?? false;
    this.fsImpl = options.fs ?? fs;
    this.configPath = path.join(userDataDir, CONFIG_FILE);
  }

  get walletSyncEncryptionKey(): string {
    return this.config.walletSyncEncryptionKey;
  }

  /** Carga la config existente o genera una nueva la primera vez. Idempotente. */
  loadOrCreate(): void {
    cleanStaleTempFiles(this.configPath, this.fsImpl);
    if (this.fsImpl.existsSync(this.configPath)) {
      const cfg = readJsonFile<Partial<SecretsConfig>>(this.configPath, this.fsImpl);
      if (!isValidKey(cfg.walletSyncEncryptionKey)) {
        throw new ConfigFileCorruptError(this.configPath, 'walletSyncEncryptionKey ausente o no válida (debe ser de 32 bytes en base64)');
      }
      this.config = { walletSyncEncryptionKey: cfg.walletSyncEncryptionKey };
      return;
    }
    if (this.databaseExists) throw new SecretsFileMissingError(this.configPath);
    this.createNewKey();
  }

  /**
   * Genera y persiste una clave nueva. Solo se llama en el primer arranque o tras la
   * confirmación explícita del usuario (las claves y copias de la anterior dejan de leerse).
   */
  createNewKey(): void {
    this.config = {
      // 32 bytes reales en base64 — mismo formato que loadMasterKey() espera
      // decodificar (`Buffer.from(b64, 'base64').length === 32`).
      walletSyncEncryptionKey: crypto.randomBytes(32).toString('base64'),
    };
    // 0o600 y escritura atómica (temporal + rename), como electron-db.json.
    writeJsonFileAtomic(this.configPath, this.config, this.fsImpl);
  }
}
