-- 044 — Versión de las transacciones (#738, auditoría RENDIMIENTO-02). Una fila
-- por conjunto de datos con un valor opaco que cambia en cada escritura: sirve
-- para saber si una caché de servidor (los emparejamientos de traspasos del
-- Historial, #738; los eventos de posición del P&L, #739) sigue vigente sin
-- recorrer los datos. Dos disparadores por sentencia (uno para INSERT, UPDATE y
-- DELETE, otro para TRUNCATE) cubren cualquier escritura, venga de una ruta, de
-- una importación o de una restauración, sin depender de que cada una avise.
-- El valor es un UUID nuevo en cada cambio (no un contador): una restauración
-- que devolviera la tabla a un valor anterior no podría repetir uno ya visto.
-- Se actualiza dentro de la transacción del que escribe, así que una lectura
-- solo ve versiones ya confirmadas. No cambia ningún dato existente.
-- Idempotente.
-- Reversión: migrations/down/044_version_transacciones.sql
CREATE TABLE IF NOT EXISTS versiones_datos (
  nombre  TEXT PRIMARY KEY,
  version TEXT NOT NULL DEFAULT gen_random_uuid()::text
);

INSERT INTO versiones_datos (nombre) VALUES ('transacciones') ON CONFLICT (nombre) DO NOTHING;

CREATE OR REPLACE FUNCTION marcar_version_transacciones() RETURNS trigger AS $$
BEGIN
  UPDATE versiones_datos SET version = gen_random_uuid()::text WHERE nombre = 'transacciones';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_version_transacciones ON transactions;
CREATE TRIGGER trg_version_transacciones
  AFTER INSERT OR UPDATE OR DELETE ON transactions
  FOR EACH STATEMENT EXECUTE FUNCTION marcar_version_transacciones();

DROP TRIGGER IF EXISTS trg_version_transacciones_truncate ON transactions;
CREATE TRIGGER trg_version_transacciones_truncate
  AFTER TRUNCATE ON transactions
  FOR EACH STATEMENT EXECUTE FUNCTION marcar_version_transacciones();
