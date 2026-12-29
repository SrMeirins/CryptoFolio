import fs from 'fs';
import path from 'path';

export interface DatabaseExistsFs {
  existsSync(p: string): boolean;
  readdirSync(p: string): string[];
}

/** ¿Hay un clúster de Postgres creado en userData? */
export function clusterExists(userDataDir: string, fsImpl: Pick<DatabaseExistsFs, 'existsSync'> = fs): boolean {
  return fsImpl.existsSync(path.join(userDataDir, 'pgdata', 'PG_VERSION'));
}

/**
 * ¿Hay datos previos de la app? Un clúster creado o copias automáticas con contenido
 * (cifradas con la clave anterior): en ambos casos no se genera una clave nueva en silencio.
 */
export function databaseExists(userDataDir: string, fsImpl: DatabaseExistsFs = fs): boolean {
  if (clusterExists(userDataDir, fsImpl)) return true;
  try {
    return fsImpl.readdirSync(path.join(userDataDir, 'backups', 'app')).length > 0;
  } catch {
    return false;
  }
}
