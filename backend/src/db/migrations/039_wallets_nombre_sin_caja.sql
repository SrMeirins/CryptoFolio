-- 039 — Nombres de wallet únicos sin distinguir mayúsculas (#722). Antes se
-- podían crear «AUD Ledger» y «aud ledger», casi idénticas en los selectores.
-- Las que ya se repiten no se fusionan: se conserva la más antigua (o la del
-- sistema) y las demás se renombran con « (2)», « (3)», etc. Cada renombrado
-- queda en wallets_renombradas para avisarlo en la campana hasta que el
-- usuario le cambie el nombre o la borre. Las operaciones no cambian: apuntan
-- a la wallet por su id.
-- Idempotente. Reversión: migrations/down/039_wallets_nombre_sin_caja.sql
CREATE TABLE IF NOT EXISTS wallets_renombradas (
  wallet_id       UUID PRIMARY KEY REFERENCES wallets(id) ON DELETE CASCADE,
  nombre_anterior TEXT NOT NULL,
  renombrada_en   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
DECLARE
  r     RECORD;
  k     INT;
  nuevo TEXT;
BEGIN
  FOR r IN
    SELECT id, name FROM (
      SELECT id, name, lower(name) AS clave,
             row_number() OVER (PARTITION BY lower(name) ORDER BY is_system DESC, created_at, id) AS n
      FROM wallets
    ) d
    WHERE n > 1
    ORDER BY clave, n
  LOOP
    k := 2;
    LOOP
      nuevo := r.name || ' (' || k || ')';
      EXIT WHEN NOT EXISTS (SELECT 1 FROM wallets WHERE lower(name) = lower(nuevo));
      k := k + 1;
    END LOOP;
    UPDATE wallets SET name = nuevo WHERE id = r.id;
    INSERT INTO wallets_renombradas (wallet_id, nombre_anterior) VALUES (r.id, r.name)
    ON CONFLICT (wallet_id) DO NOTHING;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS wallets_nombre_sin_caja ON wallets (lower(name));
