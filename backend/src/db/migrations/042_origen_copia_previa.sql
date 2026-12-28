-- 042 — Origen de las copias previas (#864). La lista de copias previas de
-- Ajustes dice qué las generó: restaurar una copia, importar un CSV con otra
-- zona horaria o borrar todos los datos. Las anteriores a esta migración
-- quedan con origen NULL (la interfaz las muestra como «Origen desconocido»).
-- Solo añade una columna nullable: no cambia datos. Idempotente.
-- Reversión: migrations/down/042_origen_copia_previa.sql
ALTER TABLE backup_snapshots ADD COLUMN IF NOT EXISTS origen TEXT;
ALTER TABLE backup_snapshots DROP CONSTRAINT IF EXISTS backup_snapshots_origen_check;
ALTER TABLE backup_snapshots ADD CONSTRAINT backup_snapshots_origen_check
  CHECK (origen IS NULL OR origen IN ('restauracion', 'zona-horaria', 'borrado'));
