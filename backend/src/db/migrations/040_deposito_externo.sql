-- 040 — Marca propia para los depósitos de cripto externo (#721). Hasta ahora
-- se reconocían por el texto «Depósito de cripto externo» de la nota, que el
-- usuario puede editar: al cambiarla, un depósito sin coste salía de los avisos
-- y de la revisión al importar, y escribir la frase en una operación manual
-- bloqueaba la siguiente importación. Se marcan las operaciones importadas como
-- DEPOSIT_CRYPTO (tal como se importaron, aunque después se editaran), que son
-- las únicas a las que el importador ponía esa nota, con la nota original,
-- editada o borrada. Las manuales no se marcan.
-- Idempotente. Reversión: migrations/down/040_deposito_externo.sql
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS deposito_externo BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE transactions SET deposito_externo = TRUE
WHERE NOT manually_added
  AND NOT deposito_externo
  AND COALESCE(original_import->>'operation_type', operation_type::text) = 'DEPOSIT_CRYPTO';

CREATE INDEX IF NOT EXISTS idx_transactions_deposito_externo
  ON transactions(timestamp) WHERE deposito_externo AND operation_type = 'DEPOSIT_CRYPTO' AND price_per_unit IS NULL;
