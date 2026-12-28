-- Reversión de 042: quita la columna origen de las copias previas. Pierde el
-- origen de cada una; el código de la 042 lo necesita.
ALTER TABLE backup_snapshots DROP CONSTRAINT IF EXISTS backup_snapshots_origen_check;
ALTER TABLE backup_snapshots DROP COLUMN IF EXISTS origen;
