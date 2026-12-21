-- Reversión de 036: quita «pérdida justificada» y el valor NO_COMPUTABLE. Las
-- pérdidas no computables vuelven a ser LOSS (la regla anterior). Postgres no
-- borra valores de un enum: se recrea el tipo y, con él, la vista que lo usa.
UPDATE fifo_lot_consumptions
SET fiscal_event_type = (CASE WHEN gain_loss_eur < 0 THEN 'LOSS' ELSE 'GAIN' END)::fiscal_event_type
WHERE fiscal_event_type = 'NO_COMPUTABLE';
ALTER TABLE transactions DROP COLUMN IF EXISTS perdida_justificada;

DROP VIEW IF EXISTS v_fiscal_year;
ALTER TYPE fiscal_event_type RENAME TO fiscal_event_type_036;
CREATE TYPE fiscal_event_type AS ENUM ('GAIN', 'LOSS', 'NONE');
ALTER TABLE fifo_lot_consumptions
  ALTER COLUMN fiscal_event_type TYPE fiscal_event_type USING fiscal_event_type::text::fiscal_event_type;
DROP TYPE fiscal_event_type_036;

CREATE VIEW v_fiscal_year AS
SELECT
  EXTRACT(YEAR FROM consumed_at AT TIME ZONE 'Europe/Madrid')::INTEGER AS fiscal_year,
  SUM(gain_loss_eur) AS total_gain_loss_eur,
  SUM(CASE WHEN gain_loss_eur > 0 THEN gain_loss_eur ELSE 0 END) AS total_gains_eur,
  SUM(CASE WHEN gain_loss_eur < 0 THEN gain_loss_eur ELSE 0 END) AS total_losses_eur,
  COUNT(*) AS num_operations
FROM fifo_lot_consumptions
WHERE fiscal_event_type != 'NONE'
GROUP BY fiscal_year
ORDER BY fiscal_year;
