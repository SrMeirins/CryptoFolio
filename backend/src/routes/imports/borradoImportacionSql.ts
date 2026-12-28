// SQL del borrado de una importación (importsCrud.ts), compartido con el test
// de la migración 041 (#736) para que compruebe los planes de las consultas
// reales: si cambian aquí, el test las mide tal como quedan.

// Consumos de las operaciones de la importación y de los lotes que abrieron.
export const SQL_BORRAR_CONSUMOS_IMPORTACION = `DELETE FROM fifo_lot_consumptions
           WHERE consuming_transaction_id = ANY($1::uuid[])
              OR lot_id IN (
                SELECT id FROM fifo_lots WHERE open_transaction_id = ANY($1::uuid[])
              )`;

// Lotes abiertos por las operaciones de la importación.
export const SQL_BORRAR_LOTES_IMPORTACION = 'DELETE FROM fifo_lots WHERE open_transaction_id = ANY($1::uuid[])';

// Operaciones de la importación, después de quitar sus lotes y consumos.
export const SQL_BORRAR_OPERACIONES_IMPORTACION = 'DELETE FROM transactions WHERE import_id = $1';
