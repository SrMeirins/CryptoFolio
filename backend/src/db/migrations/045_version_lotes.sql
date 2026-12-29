-- 045 - Versión de los lotes FIFO (#739). Complementa la 044: los eventos de
-- posición del P&L (modules/pnl/positions) salen de fifo_lots y
-- fifo_lot_consumptions, que el motor reescribe en cada recálculo y que la
-- versión de transacciones no cubre (el motor escribe tras confirmar el cambio
-- de la operación, y su price_per_unit de rendimientos no la mueve). Una fila
-- más en versiones_datos con un UUID nuevo en cada sentencia que toque lotes o
-- consumos (INSERT, UPDATE, DELETE y TRUNCATE). La caché de eventos se valida
-- con las dos versiones, leídas antes que los datos. Se actualiza dentro de la
-- transacción del que escribe: una lectura solo ve versiones ya confirmadas.
-- Solo el motor escribe estas tablas, y lo hace bajo su bloqueo consultivo, así
-- que no añade competencia por la fila. No cambia ningún dato existente.
-- Idempotente. Reversión: migrations/down/045_version_lotes.sql
INSERT INTO versiones_datos (nombre) VALUES ('lotes') ON CONFLICT (nombre) DO NOTHING;

CREATE OR REPLACE FUNCTION marcar_version_lotes() RETURNS trigger AS $$
BEGIN
  UPDATE versiones_datos SET version = gen_random_uuid()::text WHERE nombre = 'lotes';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_version_lotes ON fifo_lots;
CREATE TRIGGER trg_version_lotes
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON fifo_lots
  FOR EACH STATEMENT EXECUTE FUNCTION marcar_version_lotes();

DROP TRIGGER IF EXISTS trg_version_consumos ON fifo_lot_consumptions;
CREATE TRIGGER trg_version_consumos
  AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON fifo_lot_consumptions
  FOR EACH STATEMENT EXECUTE FUNCTION marcar_version_lotes();
