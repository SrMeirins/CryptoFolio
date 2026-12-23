import { Response } from 'express';
import type { PoolClient } from 'pg';
import { db } from '../../db/client';
import { intentarBloquearMotor } from '../../modules/fifo/engine';
import { cambiarYRecalcular } from '../../modules/fifo/recalculo';
import { marcarRecalculoPendiente } from '../../modules/fifo/recalculoPendiente';
import { sendInternalError } from '../../middleware/errorHandler';
import { BackupFormatError, type OpenedBackup } from '../../modules/backup/backupEnvelope';
import { restoreBackup, revertSnapshot } from '../../modules/backup/backupRestore';
import { borrarTodosLosDatos } from '../../modules/backup/borrarDatos';
import { esNombreRepetido } from '../../modules/wallets/nombres';

// Piezas comunes de las rutas de copias manuales (#453) y automáticas (#454).

// Derivar una clave con Argon2id usa 64 MiB y unos cientos de ms, y restaurar
// sustituye todos los datos: una operación de copia a la vez.
let busy = false;
export async function exclusive(res: Response, fn: () => Promise<void>): Promise<void> {
  if (busy) {
    res.status(429).json({ error: 'Ya hay una copia en curso. Espera a que termine.' });
    return;
  }
  busy = true;
  try { await fn(); } finally { busy = false; }
}

// Errores de la copia: mensaje claro y sin detalles internos. Un valor que
// Postgres no acepta (tipo o restricción) también es una copia que no encaja.
export function sendBackupError(res: Response, err: unknown, context: string): void {
  if (err instanceof RecalculoEnCurso) {
    res.status(409).json({ error: err.message, code: 'recalculo' });
    return;
  }
  if (err instanceof BackupFormatError) {
    res.status(err.code === 'version' ? 409 : 400).json({ error: err.message, code: err.code });
    return;
  }
  // Dos wallets que la BD considera el mismo nombre (#722) y el renombrado no separó.
  if (esNombreRepetido(err)) {
    res.status(400).json({ error: 'La copia tiene dos wallets con el mismo nombre (sin distinguir mayúsculas). No se ha cambiado nada.', code: 'datos' });
    return;
  }
  const pgCode = (err as { code?: unknown }).code;
  if (typeof pgCode === 'string' && /^2[23]/.test(pgCode)) {
    res.status(400).json({ error: 'Los datos de la copia no encajan con la base de datos. No se ha cambiado nada.', code: 'datos' });
    return;
  }
  sendInternalError(res, err, context, 'No se pudo completar la operación con la copia');
}

class RecalculoEnCurso extends Error {
  constructor() { super('Hay un recálculo en curso. Espera a que termine.'); }
}

// El bloqueo del motor va primero: así no se sustituyen los datos a mitad de un
// recálculo. No se espera: la petición caducaría y el cambio se aplicaría después.
async function exigirMotorLibre(client: PoolClient): Promise<void> {
  if (!(await intentarBloquearMotor(client))) throw new RecalculoEnCurso();
}

// La marca queda en la misma transacción que los datos (#712).

/** Restaura una copia ya abierta (con su estado previo); el FIFO se recalcula después, sin esperarlo. */
export async function restoreAndRecalc(opened: OpenedBackup) {
  const { snapshotId } = await cambiarYRecalcular('tras restaurar una copia', () => db.transaction(async client => {
    await exigirMotorLibre(client);
    const restored = await restoreBackup(client, opened.data, opened.schema);
    await marcarRecalculoPendiente(client);
    return restored;
  }));
  return { restored: opened.counts, snapshotId };
}

/** Vuelve a una copia previa y recalcula igual que al restaurar. False si no existe. */
export async function revertAndRecalc(id: string): Promise<boolean> {
  return cambiarYRecalcular('tras volver a una copia previa', () => db.transaction(async client => {
    await exigirMotorLibre(client);
    if (!(await revertSnapshot(client, id))) return false;
    await marcarRecalculoPendiente(client);
    return true;
  }));
}

/** Borra todos los datos tras guardar el estado actual como copia previa (#723). */
export async function borrarTodo(): Promise<{ snapshotId: string | null }> {
  return db.transaction(async client => {
    await exigirMotorLibre(client);
    return borrarTodosLosDatos(client);
  });
}
