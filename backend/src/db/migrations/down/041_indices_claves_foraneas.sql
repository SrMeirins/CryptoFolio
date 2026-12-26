-- Reversión de 041: quita los dos índices. No toca datos.
DROP INDEX IF EXISTS idx_transactions_linked;
DROP INDEX IF EXISTS idx_fifo_lots_open_tx;
