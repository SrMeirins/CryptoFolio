-- 034 — Índices para las búsquedas por activo y por importación (#684).
-- Nueva operación comprueba si un símbolo ya aparece en el historial comparando
-- UPPER(asset), UPPER(cost_asset) y UPPER(fee_asset) (las columnas no fuerzan
-- mayúsculas), y las consultas por importación filtran por import_id. Sin estos
-- índices, cada vista previa y cada borrado de importación recorren la tabla.
-- Solo índices: no cambia datos. Idempotente.
-- Reversión: migrations/down/034_indices_busquedas.sql
CREATE INDEX IF NOT EXISTS idx_transactions_asset_upper      ON transactions (UPPER(asset));
CREATE INDEX IF NOT EXISTS idx_transactions_cost_asset_upper ON transactions (UPPER(cost_asset));
CREATE INDEX IF NOT EXISTS idx_transactions_fee_asset_upper  ON transactions (UPPER(fee_asset));
CREATE INDEX IF NOT EXISTS idx_transactions_import           ON transactions (import_id);
