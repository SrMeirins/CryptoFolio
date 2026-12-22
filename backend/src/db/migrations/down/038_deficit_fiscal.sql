-- Reversión de 038: quita la ganancia de las partes sin lote computadas con
-- coste 0 (con sus lotes propios) y las dos columnas. El resto del FIFO no cambia.
DELETE FROM fifo_lot_consumptions WHERE lot_id IN (SELECT id FROM fifo_lots WHERE por_deficit);
DELETE FROM fifo_lots WHERE por_deficit;
ALTER TABLE fifo_lots DROP COLUMN IF EXISTS por_deficit;
ALTER TABLE fifo_shortfalls DROP COLUMN IF EXISTS efecto_fiscal;
