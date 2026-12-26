// SQL de capitalFlows.ts compartido con el test de la migración 041 (#736),
// que comprueba que usa idx_fifo_lots_open_tx.

// Unidades por las que abre lote por déficit cada depósito emparejado (#681).
export const SQL_LOTES_POR_DEFICIT = `SELECT open_transaction_id AS id, SUM(quantity_original)::float AS q
       FROM fifo_lots WHERE open_transaction_id = ANY($1::uuid[]) GROUP BY open_transaction_id`;
