-- Reversión de 039: quita el índice y devuelve a las wallets renombradas su
-- nombre anterior (vuelven a poder repetirse con distinta caja), salvo si el
-- usuario ya les cambió el nombre u otra lo usa tal cual. Los espacios
-- quitados de los extremos no se recuperan.
DROP INDEX IF EXISTS wallets_nombre_sin_caja;
UPDATE wallets w SET name = r.nombre_anterior
FROM wallets_renombradas r
WHERE r.wallet_id = w.id
  AND w.name = r.nombre_nuevo
  AND NOT EXISTS (SELECT 1 FROM wallets o WHERE o.name = r.nombre_anterior);
DROP TABLE IF EXISTS wallets_renombradas;
