import { createHmac } from 'crypto';
import { db } from '../../db/client';
import { autoBackupAvailability, failureMessage } from './autoBackup';
import { buildBackup } from './backupEnvelope';
import { readBackupData } from './backupTables';
import { listPreviaBackups, previaName, rotatePreviaBackups, writePreviaBackup } from './autoBackupStore';

// Copia de seguridad previa a MIGRAR la base de datos (#729), en la app de
// escritorio. No confundir con copiaPrevia.ts (#550), que es la copia previa a
// IMPORTAR operaciones, la hace runAutoBackup y respeta el ajuste de Importar.
//
// Esta copia protege la actualización de la app, así que se hace siempre que haya
// migraciones pendientes, aunque las copias automáticas estén desactivadas en
// Ajustes. Para que no estropee las automáticas lleva nombre propio
// (cryptofolio-previa-...): no cuenta en su límite ni las rota. Se conservan solo
// las PREVIAS_CONSERVADAS más recientes, y si la base no ha cambiado desde la
// última se reutiliza en lugar de crear otra (una migración que falla en cada
// arranque no llena la carpeta). Cifrada con la clave del equipo, nunca en claro:
// sin carpeta o sin clave se avisa y se sigue (Electron siempre fija ambas).
// Si se puede y falla, no se migra: sin red de seguridad no se toca la base.

/** Código de salida del backend cuando falla la copia previa (lo reconoce Electron). */
export const EXIT_COPIA_PREVIA_FALLIDA = 21;

export class CopiaPreviaMigracionError extends Error {
  constructor(motivo?: string) {
    super('No se pudo hacer la copia de seguridad previa a actualizar la base de datos, así que no se ha tocado nada. '
      + (motivo ? `${motivo} ` : '') + 'Libera espacio o revisa los permisos de la carpeta de copias y vuelve a abrir CryptoFolio.');
    this.name = 'CopiaPreviaMigracionError';
  }
}

export type ResultadoCopiaMigracion =
  | { estado: 'hecha'; nombre: string }
  | { estado: 'reutilizada'; nombre: string }
  | { estado: 'no-disponible' };

export async function copiaPreviaMigracion(now = new Date()): Promise<ResultadoCopiaMigracion> {
  const av = autoBackupAvailability();
  if (!av.available) {
    console.warn('[migrations] Sin carpeta o clave de copias: se migra sin copia previa.');
    return { estado: 'no-disponible' };
  }
  try {
    // La base aún tiene el esquema anterior: las tablas que no existan se dan por vacías.
    const data = await readBackupData(db, { omitirAusentes: true });
    const huella = createHmac('sha256', av.key).update(JSON.stringify(data)).digest('hex').slice(0, 16);
    const [ultima] = await listPreviaBackups(av.dir);
    if (ultima?.huella === huella) {
      console.log(`[migrations] La base no ha cambiado desde la copia previa ${ultima.name}: se reutiliza.`);
      return { estado: 'reutilizada', nombre: ultima.name };
    }
    const file = await buildBackup(data, { machineKey: av.key }, now);
    const nombre = previaName(now, huella);
    await writePreviaBackup(av.dir, nombre, JSON.stringify(file));
    await rotatePreviaBackups(av.dir);
    console.log(`[migrations] Copia previa hecha: ${nombre}`);
    return { estado: 'hecha', nombre };
  } catch (err) {
    console.error('[migrations] copia previa fallida:', (err as NodeJS.ErrnoException).code ?? (err as Error).name);
    throw new CopiaPreviaMigracionError(failureMessage(err));
  }
}
