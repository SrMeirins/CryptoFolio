-- 033 — Las retiradas manuales sin wallet de destino guardadas antes de #680 se
-- quedaron con destination_pending = FALSE y no salían en el aviso de destino
-- pendiente. Se marcan como pendientes, igual que hace ya la edición manual.
-- Idempotente: solo toca WITHDRAW manuales sin destino aún sin marcar; no toca
-- las importadas ni las que tienen destino.
-- Reversión: migrations/down/033_retiradas_manuales_pendientes.sql
UPDATE transactions
SET destination_pending = TRUE, updated_at = NOW()
WHERE operation_type = 'WITHDRAW'
  AND manually_added = TRUE
  AND destination_wallet_id IS NULL
  AND destination_pending = FALSE;
