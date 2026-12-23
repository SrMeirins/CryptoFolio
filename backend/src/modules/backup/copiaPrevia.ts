import { db } from '../../db/client';
import { readAjustesImportacion } from '../importar/ajustesImportacion';
import { autoBackupAvailability, lastAutoBackupFailure, runAutoBackup } from './autoBackup';

// Copia de seguridad previa a IMPORTAR (#550). No confundir con
// copiaPreviaMigracion.ts (#729), la previa a MIGRAR la base al actualizar la app de
// escritorio: aquella tiene nombre propio y no depende del ajuste de Importar.
// Esta usa runAutoBackup, así que cuenta y rota como una copia automática.
//
// Copia de seguridad previa a importar (#550). Se hace antes de escribir nada.
// Sin carpeta o sin clave de copias no se puede hacer (nunca se guarda en claro):
// se avisa y se sigue, porque la campana ya lo señala. Si se puede y falla, no se
// importa: sin red de seguridad no se toca la base de datos.

export type CopiaPrevia =
  | { estado: 'hecha'; nombre: string }
  | { estado: 'desactivada' }
  | { estado: 'no-disponible' };

export class CopiaPreviaError extends Error {
  constructor(motivo?: string) {
    super('No se pudo hacer la copia de seguridad previa, así que no se ha importado nada. '
      + (motivo ? `${motivo} ` : '') + 'Revisa el espacio y los permisos de la carpeta de copias, o desactiva la copia previa en Importar, Más opciones.');
    this.name = 'CopiaPreviaError';
  }
}

export async function copiaPreviaImportacion(): Promise<CopiaPrevia> {
  const { backupBefore } = await readAjustesImportacion(db);
  if (!backupBefore) return { estado: 'desactivada' };
  if (!autoBackupAvailability().available) return { estado: 'no-disponible' };
  try {
    const { name } = await runAutoBackup();
    return { estado: 'hecha', nombre: name };
  } catch {
    // El motivo ya viene sin rutas ni detalles internos (autoBackup.failureMessage).
    throw new CopiaPreviaError(lastAutoBackupFailure()?.message);
  }
}
