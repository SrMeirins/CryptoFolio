import fs from 'fs';
import crypto from 'crypto';
import { ConfigFileCorruptError, cleanStaleTempFiles, readJsonFile, writeJsonFileAtomic, type ConfigFs } from './config-file';

export interface DbConfig {
  password: string;
  port: number;
}

export class DbConfigMissingError extends Error {
  constructor(readonly filePath: string) {
    super(
      `Falta el fichero de acceso a la base de datos (${filePath}), pero ya existe una base de datos.\n` +
      'CryptoFolio no ha creado una contraseña nueva para no dejar la base inaccesible.\n' +
      'Qué hacer: cierra la aplicación, restaura electron-db.json desde una copia de seguridad ' +
      'y vuelve a abrirla.',
    );
    this.name = 'DbConfigMissingError';
  }
}

/**
 * La contraseña se reutiliza entre arranques; el puerto se re-verifica en cada uno.
 * Con clúster existente y sin fichero no se inventa una contraseña: no coincidiría con la
 * del clúster y se pisaría en silencio.
 */
export async function loadOrCreateDbConfig(
  configPath: string,
  clusterExists: boolean,
  pickPort: () => Promise<number>,
  fsImpl: ConfigFs & { existsSync(p: string): boolean } = fs,
): Promise<DbConfig> {
  cleanStaleTempFiles(configPath, fsImpl);
  let password: string;
  if (fsImpl.existsSync(configPath)) {
    const existing = readJsonFile<Partial<DbConfig>>(configPath, fsImpl);
    if (typeof existing.password !== 'string' || existing.password === '') {
      throw new ConfigFileCorruptError(configPath, 'falta password');
    }
    password = existing.password;
  } else if (clusterExists) {
    throw new DbConfigMissingError(configPath);
  } else {
    password = crypto.randomBytes(24).toString('hex');
  }
  const config: DbConfig = { password, port: await pickPort() };
  writeJsonFileAtomic(configPath, config, fsImpl);
  return config;
}
