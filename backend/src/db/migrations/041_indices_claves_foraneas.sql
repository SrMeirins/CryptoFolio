-- 041 — Índices para dos claves foráneas sin índice (#736, auditoría
-- RENDIMIENTO-06). Al borrar una transacción, Postgres comprueba
-- fifo_lots.open_transaction_id (ON DELETE RESTRICT) y
-- transactions.linked_tx_id (ON DELETE SET NULL); sin índice recorre ambas
-- tablas por cada fila, y deshacer una importación grande crece de forma
-- cuadrática. También los usan el borrado de una importación, el motor FIFO y
-- los flujos de capital (open_transaction_id = ANY(...)).
-- Solo índices: no cambia datos. Idempotente.
-- Sin CONCURRENTLY: run-migrations.ts envuelve cada migración en BEGIN/COMMIT,
-- donde no se admite, y en una app de un solo usuario el bloqueo de escritura
-- mientras se crean dura muy poco y ocurre al arrancar, antes de servir.
-- Reversión: migrations/down/041_indices_claves_foraneas.sql
CREATE INDEX IF NOT EXISTS idx_fifo_lots_open_tx ON fifo_lots(open_transaction_id);
CREATE INDEX IF NOT EXISTS idx_transactions_linked ON transactions(linked_tx_id) WHERE linked_tx_id IS NOT NULL;
