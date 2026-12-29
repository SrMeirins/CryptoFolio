-- Reversión de 044: quita los disparadores, la función y la tabla de versiones.
-- No toca transacciones.
DROP TRIGGER IF EXISTS trg_version_transacciones_truncate ON transactions;
DROP TRIGGER IF EXISTS trg_version_transacciones ON transactions;
DROP FUNCTION IF EXISTS marcar_version_transacciones();
DROP TABLE IF EXISTS versiones_datos;
