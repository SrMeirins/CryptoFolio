-- Reversión de 037: las pérdidas no computables vuelven a restar como pérdida
-- (y las de resultado 0, a GAIN, como las guardaba el motor).
UPDATE fifo_lot_consumptions
SET fiscal_event_type = (CASE WHEN gain_loss_eur < 0 THEN 'LOSS' ELSE 'GAIN' END)::fiscal_event_type
WHERE fiscal_event_type = 'NO_COMPUTABLE';
