import fs from 'fs';
import path from 'path';

/** Subconjunto de `fs` que usa este módulo; se inyecta en los tests. */
export interface ConfigFs {
  readFileSync(p: string, enc: 'utf8'): string;
  openSync(p: string, flags: string, mode: number): number;
  writeSync(fd: number, data: string): number;
  fsyncSync(fd: number): void;
  closeSync(fd: number): void;
  renameSync(from: string, to: string): void;
  unlinkSync(p: string): void;
  readdirSync(p: string): string[];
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

/**
 * Lee un JSON de configuración; ante fallo lanza un error con la ruta y la acción
 * recomendada. El motivo es fijo: el mensaje de `JSON.parse` puede incluir un
 * fragmento del contenido (la clave o la contraseña) y acabaría en el diálogo y el log.
 */
export function readJsonFile<T>(filePath: string, fsImpl: Pick<ConfigFs, 'readFileSync'> = fs): T {
  let text: string;
  try {
    text = fsImpl.readFileSync(filePath, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new ConfigFileCorruptError(filePath, `no se puede leer el fichero${code ? ` (${code})` : ''}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ConfigFileCorruptError(filePath, 'JSON no válido');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ConfigFileCorruptError(filePath, 'el contenido no es un objeto JSON');
  }
  return parsed as T;
}

function tmpPrefix(filePath: string): string {
  return `.${path.basename(filePath)}.`;
}

/** Borra los temporales residuales de una escritura interrumpida de ese fichero. */
export function cleanStaleTempFiles(filePath: string, fsImpl: Pick<ConfigFs, 'readdirSync' | 'unlinkSync'> = fs): void {
  const dir = path.dirname(filePath);
  const prefix = tmpPrefix(filePath);
  let names: string[];
  try { names = fsImpl.readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (name.startsWith(prefix) && name.endsWith('.tmp')) {
      try { fsImpl.unlinkSync(path.join(dir, name)); } catch { /* mejor esfuerzo */ }
    }
  }
}

/** Escritura atómica: temporal con fsync en la misma carpeta y `rename` sobre el destino. */
export function writeJsonFileAtomic(filePath: string, data: unknown, fsImpl: ConfigFs = fs): void {
  const tmp = path.join(path.dirname(filePath), `${tmpPrefix(filePath)}${process.pid}.tmp`);
  try {
    const fd = fsImpl.openSync(tmp, 'w', 0o600);
    try {
      fsImpl.writeSync(fd, JSON.stringify(data, null, 2));
      fsImpl.fsyncSync(fd);
    } finally {
      fsImpl.closeSync(fd);
    }
    fsImpl.renameSync(tmp, filePath);
  } catch (e) {
    try { fsImpl.unlinkSync(tmp); } catch { /* el temporal puede no existir */ }
    throw e;
  }
}
