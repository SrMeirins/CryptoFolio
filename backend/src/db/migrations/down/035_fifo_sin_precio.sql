-- Reversión de 035: quita las operaciones valoradas sin precio (el motor las
-- sigue anotando como avisos de cada ejecución).
DROP TABLE IF EXISTS fifo_sin_precio;
