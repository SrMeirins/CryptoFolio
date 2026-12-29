-- Reversión de 045: quita los disparadores, la función y la fila de versión de lotes.
-- No toca lotes ni consumos.
DROP TRIGGER IF EXISTS trg_version_consumos ON fifo_lot_consumptions;
DROP TRIGGER IF EXISTS trg_version_lotes ON fifo_lots;
DROP FUNCTION IF EXISTS marcar_version_lotes();
DELETE FROM versiones_datos WHERE nombre = 'lotes';
