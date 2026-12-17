-- Reversión de 037: las pérdidas no computables vuelven a restar como pérdida.
UPDATE fifo_lot_consumptions SET fiscal_event_type = 'LOSS' WHERE fiscal_event_type = 'NO_COMPUTABLE';
