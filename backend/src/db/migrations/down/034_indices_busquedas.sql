-- Reversión de 034: elimina los índices de las búsquedas por activo y por
-- importación. No toca datos.
DROP INDEX IF EXISTS idx_transactions_asset_upper;
DROP INDEX IF EXISTS idx_transactions_cost_asset_upper;
DROP INDEX IF EXISTS idx_transactions_fee_asset_upper;
DROP INDEX IF EXISTS idx_transactions_import;
