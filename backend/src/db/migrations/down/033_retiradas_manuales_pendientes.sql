-- Reversión de 033: devuelve a destination_pending = FALSE las WITHDRAW manuales
-- sin destino, que es lo que guardaba el código anterior a #680. Límite: no
-- distingue las que marcó la migración de las que marcó después el código nuevo
-- (en ambos casos el código anterior las dejaba en FALSE, así que el estado
-- resultante es el que tendría la base de datos sin el arreglo).
UPDATE transactions
SET destination_pending = FALSE, updated_at = NOW()
WHERE operation_type = 'WITHDRAW'
  AND manually_added = TRUE
  AND destination_wallet_id IS NULL
  AND destination_pending = TRUE;
