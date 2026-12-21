-- 037 — Reclasifica las pérdidas ya calculadas que no computan (#708): las de
-- una donación (GIFT_SENT) en el activo donado y las de una pérdida (LOST) sin
-- «pérdida justificada». Así Fiscal cuadra sin esperar a un recálculo del
-- FIFO, que hace lo mismo. La comisión de una donación pagada en otro activo
-- es una transmisión aparte y sigue computando. Una pérdida sin justificar
-- tampoco computa si su lote tenía coste 0 (resultado 0, guardado como GAIN).
-- No cambia ningún importe.
-- Idempotente.
-- Reversión: migrations/down/037_reclasificar_perdidas_no_computables.sql
UPDATE fifo_lot_consumptions c
SET fiscal_event_type = 'NO_COMPUTABLE'
FROM transactions t, fifo_lots l
WHERE t.id = c.consuming_transaction_id
  AND l.id = c.lot_id
  AND l.asset = t.asset
  AND ((t.operation_type = 'GIFT_SENT' AND c.fiscal_event_type = 'LOSS')
       OR (t.operation_type = 'LOST' AND NOT t.perdida_justificada
           AND c.fiscal_event_type IN ('GAIN', 'LOSS')));
