import fs from 'fs';
import path from 'path';

/** Subconjunto de `fs` que usa este módulo; se inyecta en los tests. */
export interface ConfigFs {
  readFileSync(p: string, enc: 'utf8'): string;
  writeFileSync(p: string, data: string, opts: { mode: number }): void;
  renameSync(from: string, to: string): void;
  unlinkSync(p: string): void;
}

export class ConfigFileCorruptError extends Error {
  constructor(readonly filePath: string, readonly reason: string) {
    super(
      `El fichero de configuración está dañado o no se puede leer: ${filePath}\n` +
      `Motivo: ${reason}\n` +
      'Qué hacer: cierra la aplicación, restaura ese fichero desde una copia de seguridad ' +
      '(o desde la copia del sistema) y vuelve a abrirla. No lo borres si ya tienes datos ' +
      'guardados: podrías perder el acceso a las claves y a las copias cifradas.',
    );
    this.name = 'ConfigFileCorruptError';
  }
}

/** Lee un JSON de configuración; ante fallo lanza un error con la ruta y la acción recomendada. */
export function readJsonFile<T>(filePath: string, fsImpl: Pick<ConfigFs, 'readFileSync'> = fs): T {
  try {
    const parsed: unknown = JSON.parse(fsImpl.readFileSync(filePath, 'utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('el contenido no es un objeto JSON');
    }
    return parsed as T;
  } catch (e) {
    throw new ConfigFileCorruptError(filePath, e instanceof Error ? e.message : String(e));
  }
}

/** Escritura atómica: fichero temporal en la misma carpeta y `rename` sobre el destino. */
export function writeJsonFileAtomic(filePath: string, data: unknown, fsImpl: ConfigFs = fs): void {
  const tmp = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.tmp`);
  try {
    fsImpl.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fsImpl.renameSync(tmp, filePath);
  } catch (e) {
    try { fsImpl.unlinkSync(tmp); } catch { /* el temporal puede no existir */ }
    throw e;
  }
}
