-- 039 — Nombres de wallet únicos sin distinguir mayúsculas ni espacios de los
-- extremos (#722). Antes se podían crear «AUD Ledger», «aud ledger» y
-- «AUD Ledger » (con un espacio al final), casi idénticas en los selectores.
-- Las que ya se repiten no se fusionan: se conserva la del sistema o la más
-- antigua y las demás se renombran con « (2)», « (3)», etc., recortando el
-- nombre si hace falta para no pasar de 100 caracteres. Cada renombrado queda
-- en wallets_renombradas para avisarlo en la campana hasta que el usuario le
-- cambie el nombre o la borre. Después se quitan los espacios de los extremos
-- del resto. Las operaciones no cambian: apuntan a la wallet por su id.
-- Idempotente. Reversión: migrations/down/039_wallets_nombre_sin_caja.sql
CREATE TABLE IF NOT EXISTS wallets_renombradas (
  wallet_id       UUID PRIMARY KEY REFERENCES wallets(id) ON DELETE CASCADE,
  nombre_anterior TEXT NOT NULL,
  -- Si la wallet deja de llamarse así (la renombra el usuario o una copia
  -- restaurada), el aviso ya no aplica y la fila se borra.
  nombre_nuevo    TEXT NOT NULL,
  renombrada_en   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
DECLARE
  r      RECORD;
  k      INT;
  sufijo TEXT;
  nuevo  TEXT;
BEGIN
  FOR r IN
    SELECT id, name FROM (
      SELECT id, name, lower(btrim(name)) AS clave,
             row_number() OVER (PARTITION BY lower(btrim(name)) ORDER BY is_system DESC, created_at, id) AS n
      FROM wallets
    ) d
    WHERE n > 1
    ORDER BY clave, n
  LOOP
    k := 2;
    LOOP
      sufijo := ' (' || k || ')';
      nuevo := left(btrim(r.name), 100 - length(sufijo)) || sufijo;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM wallets WHERE lower(btrim(name)) = lower(nuevo));
      k := k + 1;
    END LOOP;
    UPDATE wallets SET name = nuevo WHERE id = r.id;
    INSERT INTO wallets_renombradas (wallet_id, nombre_anterior, nombre_nuevo) VALUES (r.id, r.name, nuevo)
    ON CONFLICT (wallet_id) DO NOTHING;
  END LOOP;
END $$;

-- Ya sin duplicados, cada nombre sin espacios en los extremos es único.
UPDATE wallets SET name = btrim(name) WHERE name <> btrim(name);

CREATE UNIQUE INDEX IF NOT EXISTS wallets_nombre_sin_caja ON wallets (lower(btrim(name)));
