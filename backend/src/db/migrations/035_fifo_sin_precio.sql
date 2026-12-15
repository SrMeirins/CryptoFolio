-- 035 — Operaciones valoradas sin precio (#706): el motor FIFO no encontró el
-- precio de mercado de un activo (ninguna fuente lo tiene o falló la red) y la
-- operación quedó valorada a 0 €. Fiscal y el PDF avisan con su recuento. El
-- motor la vacía y la rehace en cada ejecución, como los déficits. Idempotente.
-- Reversión: migrations/down/035_fifo_sin_precio.sql
CREATE TABLE IF NOT EXISTS fifo_sin_precio (
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  asset          TEXT NOT NULL CHECK (char_length(asset) <= 32),
  PRIMARY KEY (transaction_id, asset)
);
