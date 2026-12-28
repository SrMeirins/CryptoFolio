-- 043 — Intereses de margen sin lotes (#847). El motor ahora descuenta la deuda
-- de una devolución de margen aunque la wallet no tenga lotes, anota el déficit
-- de sus intereses como el de una venta y el del principal sin efecto fiscal.
-- Los lotes ya calculados siguen con el criterio anterior hasta el siguiente
-- recálculo, así que, si hay alguna devolución de margen, se deja el recálculo
-- pendiente: el arranque lo lanza (#712). No cambia ningún dato ni el esquema.
-- Idempotente: volver a aplicarla solo vuelve a pedir el recálculo.
-- Reversión: migrations/down/043_recalculo_margen_sin_lotes.sql
INSERT INTO app_config (key, value)
SELECT 'fifo_recalculo_pendiente', gen_random_uuid()::text
WHERE EXISTS (SELECT 1 FROM transactions WHERE operation_type = 'MARGIN_REPAY')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
