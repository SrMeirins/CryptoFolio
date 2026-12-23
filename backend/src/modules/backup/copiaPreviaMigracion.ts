import { autoBackupAvailability, lastAutoBackupFailure, runAutoBackup } from './autoBackup';

// Copia previa a migrar la base de datos (#729). En la app de escritorio, tras
// instalar una versión nueva, las migraciones pendientes se aplican al arrancar:
// antes se hace una copia cifrada, porque la última automática puede ser antigua.
// Sin carpeta o sin clave de copias no se puede (nunca se guarda en claro): se
// avisa y se sigue. Si se puede y falla, no se migra: sin red de seguridad no se
// toca la base de datos.

/** Código de salida del backend cuando falla la copia previa (lo reconoce Electron). */
export const EXIT_COPIA_PREVIA_FALLIDA = 21;

export class CopiaPreviaMigracionError extends Error {
  constructor(motivo?: string) {
    super('No se pudo hacer la copia de seguridad previa a actualizar la base de datos, así que no se ha tocado nada. '
      + (motivo ? `${motivo} ` : '') + 'Libera espacio o revisa los permisos de la carpeta de copias y vuelve a abrir CryptoFolio.');
    this.name = 'CopiaPreviaMigracionError';
  }
}

export type ResultadoCopiaMigracion = { estado: 'hecha'; nombre: string } | { estado: 'no-disponible' };

export async function copiaPreviaMigracion(): Promise<ResultadoCopiaMigracion> {
  if (!autoBackupAvailability().available) {
    console.warn('[migrations] Sin carpeta o clave de copias: se migra sin copia previa.');
    return { estado: 'no-disponible' };
  }
  try {
    // La base aún tiene el esquema anterior: las tablas que no existan se dan por vacías.
    const { name } = await runAutoBackup(new Date(), { omitirAusentes: true });
    console.log(`[migrations] Copia previa hecha: ${name}`);
    return { estado: 'hecha', nombre: name };
  } catch {
    throw new CopiaPreviaMigracionError(lastAutoBackupFailure()?.message);
  }
}
