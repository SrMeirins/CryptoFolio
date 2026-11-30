-- Reversión de 032: vuelve a crear la columna, vacía como estaba siempre.
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS price_eur eur_amount;
