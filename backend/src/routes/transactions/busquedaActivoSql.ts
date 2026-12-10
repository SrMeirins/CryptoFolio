// SQL de las búsquedas por activo de Nueva operación (#684), aparte para que el
// test de la migración 034 compruebe con EXPLAIN que usan sus índices.
// Un EXISTS por columna y un símbolo por consulta: con OR, o con los símbolos en
// un unnest, el planificador no estima con el valor concreto y recorre la tabla
// en vez de usar los índices de expresión sobre UPPER().

/** ¿Aparece el símbolo ($1) como activo o como activo de coste? */
export const SQL_ACTIVO_EN_CARTERA =
  `SELECT EXISTS (SELECT 1 FROM transactions WHERE UPPER(asset) = UPPER($1))
       OR EXISTS (SELECT 1 FROM transactions WHERE UPPER(cost_asset) = UPPER($1)) AS existe`;

/** ¿Conoce la app el símbolo ($1, en mayúsculas): en asset_metadata o en cualquier columna de activo? */
export const SQL_SIMBOLO_CONOCIDO =
  `SELECT EXISTS (SELECT 1 FROM asset_metadata m WHERE m.symbol = $1)
       OR EXISTS (SELECT 1 FROM transactions t WHERE UPPER(t.asset) = $1)
       OR EXISTS (SELECT 1 FROM transactions t WHERE UPPER(t.cost_asset) = $1)
       OR EXISTS (SELECT 1 FROM transactions t WHERE UPPER(t.fee_asset) = $1) AS conocido`;
