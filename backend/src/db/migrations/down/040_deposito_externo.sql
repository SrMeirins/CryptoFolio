-- Reversión de 040: quita la marca y su índice.
-- La reversión real es la copia previa a la migración (#729), no este script:
-- la 040 no cambia las notas, pero este down tampoco repone las que el usuario
-- editó o borró después, y esos depósitos dejan de aparecer como pendientes de
-- coste. Además, el código desde #721 lee la columna deposito_externo: aplicar
-- este down exige volver también a una versión anterior de la app.
DROP INDEX IF EXISTS idx_transactions_deposito_externo;
ALTER TABLE transactions DROP COLUMN IF EXISTS deposito_externo;
