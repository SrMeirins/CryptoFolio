-- 038 — Ventas con lotes insuficientes en Fiscal (#709). Cada déficit guarda su
-- efecto fiscal: 'ninguno' (un traspaso o una pérdida: no infravaloran el
-- resultado), 'sin_computar' (la parte sin lote no está en la ganancia) o
-- 'coste_cero' (computada con coste 0 por la opción prudente de Ajustes). Con
-- esa opción, la parte sin lote consume un lote propio de coste 0, marcado
-- `por_deficit`: no es una compra y no debe leerse como tal.
-- Los déficits ya guardados se clasifican aquí, solo al crear la columna, para
-- que Fiscal avise desde el primer momento. Es una aproximación: no distingue el
-- criterio «Sumar al coste», la comisión implícita de un traspaso emparejado ni
-- la comisión mayor que lo cobrado. Por eso, si hay déficits, deja el recálculo
-- pendiente: el motor los clasifica con exactitud. No cambia ningún importe.
-- Idempotente.
-- Reversión: migrations/down/038_deficit_fiscal.sql
ALTER TABLE fifo_lots ADD COLUMN IF NOT EXISTS por_deficit BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = current_schema() AND table_name = 'fifo_shortfalls' AND column_name = 'efecto_fiscal') THEN
    ALTER TABLE fifo_shortfalls ADD COLUMN efecto_fiscal TEXT NOT NULL DEFAULT 'ninguno'
      CHECK (efecto_fiscal IN ('ninguno', 'sin_computar', 'coste_cero'));
    UPDATE fifo_shortfalls s
    SET efecto_fiscal = 'sin_computar'
    FROM transactions t
    WHERE t.id = s.transaction_id
      AND t.operation_type <> 'LOST'
      -- En un traspaso solo tributa su comisión de red: la de otro activo o la que pidió justo esa cantidad.
      AND (t.operation_type NOT IN ('WITHDRAW', 'TRANSFER_INTERNAL')
           OR s.asset <> t.asset
           OR (s.requested = t.fee_amount AND s.requested <> t.amount));
    INSERT INTO app_config (key, value)
    SELECT 'fifo_recalculo_pendiente', 'true' WHERE EXISTS (SELECT 1 FROM fifo_shortfalls)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  END IF;
END $$;
