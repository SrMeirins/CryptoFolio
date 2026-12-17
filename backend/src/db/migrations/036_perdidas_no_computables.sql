-- 036 — Pérdidas no computables (#708). El art. 33.5 LIRPF no deja computar
-- las pérdidas de una donación (transmisión lucrativa inter vivos, letra c) ni
-- las no justificadas (letra a). El consumo FIFO de esas pérdidas se marca
-- NO_COMPUTABLE: no entra en el neto, la compensación ni la cuota. Una pérdida
-- (LOST) solo computa con «pérdida justificada» marcada en la transacción.
-- Las filas ya calculadas se reclasifican en la 037: un valor nuevo del enum
-- no se puede usar en la misma transacción que lo crea. Idempotente.
-- Reversión: migrations/down/036_perdidas_no_computables.sql
ALTER TYPE fiscal_event_type ADD VALUE IF NOT EXISTS 'NO_COMPUTABLE';

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS perdida_justificada BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE VIEW v_fiscal_year AS
SELECT
  EXTRACT(YEAR FROM consumed_at AT TIME ZONE 'Europe/Madrid')::INTEGER AS fiscal_year,
  SUM(gain_loss_eur) AS total_gain_loss_eur,
  SUM(CASE WHEN gain_loss_eur > 0 THEN gain_loss_eur ELSE 0 END) AS total_gains_eur,
  SUM(CASE WHEN gain_loss_eur < 0 THEN gain_loss_eur ELSE 0 END) AS total_losses_eur,
  COUNT(*) AS num_operations
FROM fifo_lot_consumptions
WHERE fiscal_event_type IN ('GAIN', 'LOSS')
GROUP BY fiscal_year
ORDER BY fiscal_year;
