-- Reversión de 040: quita la marca y su índice. Los depósitos vuelven a
-- reconocerse por la nota; los que tengan la nota editada o borrada dejan de
-- aparecer como pendientes de coste.
DROP INDEX IF EXISTS idx_transactions_deposito_externo;
ALTER TABLE transactions DROP COLUMN IF EXISTS deposito_externo;
