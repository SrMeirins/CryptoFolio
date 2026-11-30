-- 032 — Retira transactions.price_eur (#557): ningún código la ha escrito ni
-- leído nunca. El precio unitario de una operación vive en `price_per_unit`
-- (el campo «price_eur» de los formularios de operación se guarda ahí). Las
-- copias anteriores que aún traen la columna se restauran descartándola.
-- Idempotente. Reversión: migrations/down/032_retirar_price_eur.sql
ALTER TABLE transactions DROP COLUMN IF EXISTS price_eur;
