import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../db/client';
import { buildBackup, openBackup, validatePassword } from '../../modules/backup/backupEnvelope';
import { countRows, readBackupData } from '../../modules/backup/backupTables';
import { machineKey } from '../../modules/backup/backupCrypto';
import { deleteAllSnapshots, deleteSnapshot, listSnapshots } from '../../modules/backup/backupRestore';
import { exclusive, restoreAndRecalc, revertAndRecalc, sendBackupError } from './backupShared';
import { requireConfirm, sendZodError } from './settingsShared';

// Copias de seguridad (#453): exportar (en claro o cifrada), ver qué trae una
// copia, restaurarla y volver al estado anterior.

const router = Router();

const passwordSchema = z.string().max(1024).optional();
const exportSchema = z.object({ password: passwordSchema }).strict();
const openSchema = z.object({ backup: z.unknown(), password: passwordSchema });
const restoreSchema = openSchema.extend({ confirm: z.literal(true, { error: 'Esta operación requiere { "confirm": true } en el body' }) });

// ── POST /api/settings/backup ─────────────────────────────────────────────
// Con { password }, cifrada; sin ella, en claro. La contraseña viaja en el
// cuerpo, nunca en la URL.
router.post('/backup', async (req: Request, res: Response) => {
  const v = exportSchema.safeParse(req.body ?? {});
  if (!v.success) { sendZodError(res, v.error); return; }
  const invalid = validatePassword(v.data.password);
  if (invalid) { res.status(400).json({ error: invalid }); return; }
  await exclusive(res, async () => {
    res.json(await buildBackup(await readBackupData(db), { password: v.data.password }));
  });
});

// ── POST /api/settings/backup/preview ─────────────────────────────────────
// Qué trae una copia frente a lo que hay ahora. No cambia nada.
router.post('/backup/preview', async (req: Request, res: Response) => {
  const v = openSchema.safeParse(req.body);
  if (!v.success) { sendZodError(res, v.error); return; }
  await exclusive(res, async () => {
    try {
      const opened = await openBackup(v.data.backup, { password: v.data.password, machineKey: machineKey() });
      const current = countRows(await readBackupData(db));
      res.json({ schema: opened.schema, exported_at: opened.exported_at, encrypted: opened.encrypted, counts: opened.counts, current });
    } catch (err) {
      sendBackupError(res, err, '/backup/preview');
    }
  });
});

// ── POST /api/settings/backup/restore ─────────────────────────────────────
// Sustituye los datos por los de la copia tras guardar el estado actual.
router.post('/backup/restore', async (req: Request, res: Response) => {
  const v = restoreSchema.safeParse(req.body);
  if (!v.success) { sendZodError(res, v.error); return; }
  await exclusive(res, async () => {
    try {
      const opened = await openBackup(v.data.backup, { password: v.data.password, machineKey: machineKey() });
      res.json(await restoreAndRecalc(opened));
    } catch (err) {
      sendBackupError(res, err, '/backup/restore');
    }
  });
});

// ── GET /api/settings/backup/snapshots ────────────────────────────────────
router.get('/backup/snapshots', async (_req: Request, res: Response) => {
  res.json(await listSnapshots(db));
});

// ── POST /api/settings/backup/snapshots/:id/revert ────────────────────────
const idSchema = z.uuid();
router.post('/backup/snapshots/:id/revert', async (req: Request, res: Response) => {
  if (!requireConfirm(res, req.body)) return;
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) { res.status(400).json({ error: 'Identificador de copia inválido' }); return; }
  await exclusive(res, async () => {
    try {
      if (!(await revertAndRecalc(id.data))) { res.status(404).json({ error: 'Esa copia previa ya no existe' }); return; }
      res.json({ reverted: true });
    } catch (err) {
      sendBackupError(res, err, '/backup/snapshots/revert');
    }
  });
});

// ── DELETE /api/settings/backup/snapshots[/:id] ───────────────────────────
// Eliminar una copia previa (#864) no toca los datos actuales, así que no
// necesita el motor libre, pero va en `exclusive` como restaurar y volver atrás:
// así no se borra una copia mientras otra operación guarda o recorta las suyas. Una a una, o todas con la ruta de la colección.
router.delete('/backup/snapshots', async (req: Request, res: Response) => {
  if (!requireConfirm(res, req.body)) return;
  await exclusive(res, async () => { res.json({ deleted: await deleteAllSnapshots(db) }); });
});

router.delete('/backup/snapshots/:id', async (req: Request, res: Response) => {
  if (!requireConfirm(res, req.body)) return;
  const id = idSchema.safeParse(req.params.id);
  if (!id.success) { res.status(400).json({ error: 'Identificador de copia inválido' }); return; }
  await exclusive(res, async () => {
    if (!(await deleteSnapshot(db, id.data))) { res.status(404).json({ error: 'Esa copia previa ya no existe' }); return; }
    res.json({ deleted: true });
  });
});

export default router;
