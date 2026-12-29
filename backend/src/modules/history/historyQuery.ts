import { usdPerEurSql } from '../fiat/displayCurrency';
import { feeInPriceSql } from './feeInPrice';
import { buildHistoryOrderBy, buildHistoryWhere, HistoryFilters } from './listFilters';
import { comisionImplicitaSql, emparejadoSql, flowDirection, llegadaSql, VALUATION_COLUMNS, valuationCtes, valuationJoins } from './valuationSql';
import { FEE_PARENT_CTES, GROUPED_FEES_COLUMN, feeValuedCte } from './feeGrouping';
import { FEE_TYPES } from './operationGroups';

// Consulta de filas del Historial (#346/#349), común al listado paginado y a
// la exportación CSV: filtra, valora todo lo filtrado (para poder ordenar por
// valor antes de paginar) y ordena con la lista blanca de buildHistoryOrderBy.

const ROW_COLUMNS = `
  t.id, t.operation_type, t.timestamp, t.asset, t.amount, t.amount_net,
  t.cost_asset, t.cost_amount, t.price_per_unit,
  t.fee_asset, t.fee_amount, t.included_fee_asset, t.included_fee_amount,
  ${feeInPriceSql('t')} AS fee_in_price,
  t.wallet_id, w.name AS wallet_name, w.color AS wallet_color, w.type AS wallet_kind,
  t.account, t.destination_wallet_id,
  dw.name AS destination_wallet_name, dw.color AS destination_wallet_color,
  t.destination_pending, t.perdida_justificada, t.notes, t.manually_added, t.created_at, t.original_import,
  t.linked_tx_id,
  lt.timestamp AS linked_tx_timestamp,
  lt.operation_type AS linked_tx_operation_type,
  lt.amount AS linked_tx_amount,
  lt.asset AS linked_tx_asset,
  t.import_id, ci.filename AS import_filename, t.tx_hash,
  t.traspaso_salida_id, sw.name AS traspaso_origen_wallet_name,
  t.traspaso_llegada_id, t.comision_implicita,
  t.value_eur, t.value_source, t.fee_value_eur, t.fee_value_source,
  fps.parent_id AS fee_parent_id`;

type Filters = HistoryFilters & { sort: HistoryFilters['sort']; dir: HistoryFilters['dir'] };

/**
 * ¿Se agrupan las comisiones con su operación (#371)? Por defecto sí, salvo
 * con group_fees=false o si se filtra por algún tipo de comisión (entonces se
 * quieren ver como filas).
 */
export function groupingEnabled(f: Filters): boolean {
  // La tarjeta Comisiones (#407) muestra cada comisión en su fila, como las cuenta.
  return f.group_fees !== false && f.tarjeta !== 'comisiones' && !f.type?.some(t => (FEE_TYPES as readonly string[]).includes(t));
}

/**
 * CTEs con lo filtrado y valorado (#366): `filtered` trae cada transacción con
 * su valoración y su sentido (entrada/salida). El rango de importe se aplica
 * después de valorar, en la moneda pedida (en USD, con el tipo de su fecha);
 * con rango, las filas sin precio quedan fuera. Lo usan la página, los totales
 * y el CSV, así que todos respetan los mismos filtros.
 */
export function filteredValuedCtes(
  f: Filters, tz: string, grouped = false, onlyId?: string, emparejados = '{}',
): { ctes: string; params: unknown[]; tzParam: string } {
  const built = buildHistoryWhere(f, tz);
  // Zona de la aplicación (#388, #389): la de los filtros y la de los cierres
  // diarios con que se cruza cada operación.
  const all = [...built.params, tz];
  const closesTzParam = `$${all.length}`;
  // Depósitos emparejados con su salida (#681), en JSON (emparejadosJson).
  all.push(emparejados);
  const emparejadosParam = `$${all.length}`;
  const emparejado = emparejadoSql(emparejadosParam);
  // Filtro interno por id (detalle de una transacción, #373); no está en la API pública.
  let where = built.where;
  if (onlyId) { all.push(onlyId); where = `${where ? `${where} AND` : 'WHERE'} t.id = $${all.length}`; }
  const ranged = f.value_min !== undefined || f.value_max !== undefined;
  const display = f.currency === 'USD' ? `t.value_eur * (${usdPerEurSql('t.timestamp')})` : 't.value_eur';
  const range: string[] = [];
  if (f.value_min !== undefined) { all.push(f.value_min); range.push(`${display} >= $${all.length}`); }
  if (f.value_max !== undefined) { all.push(f.value_max); range.push(`${display} <= $${all.length}`); }
  // Alcance del coste (#738): la valoración se acota al conjunto FILTRADO, no a
  // la página. Los totales y flujos cubren todo lo filtrado (y ordenar por
  // valor también), así que sin filtros hay que valorar todo el historial: el
  // tiempo de una página crece con lo filtrado, no con el total del historial
  // (unas 14 000 operaciones: 249 ms con filtros estrechos frente a 647 ms sin
  // filtros; 73 frente a 128 ms con fechas). Aceptado en #738.
  // `base` (#738): los ids que cumplen los filtros de la consulta, sin valorar.
  // La valoración (lotes, consumos y precios) se acota a ellos y a las
  // comisiones agrupables, en vez de recorrer fifo_lots, fifo_lot_consumptions
  // y las tablas de precios enteras. FEE_PARENT_CTES va antes porque `val_ids`
  // incluye las comisiones con operación (su valoración va dentro de la fila).
  const ctes = `
    base AS MATERIALIZED (SELECT t.id FROM transactions t ${where}),
    ${FEE_PARENT_CTES},
    val_ids AS (
      SELECT id FROM base
      ${grouped ? 'UNION SELECT fee_id FROM fee_parent WHERE parent_id IN (SELECT id FROM base)' : ''}
    ),
    ${valuationCtes('val_ids', closesTzParam)},
    valued AS (
      SELECT t.*, ${VALUATION_COLUMNS}, ${flowDirection(emparejado)},
        ${emparejado} AS traspaso_salida_id,
        ${llegadaSql(emparejadosParam)} AS traspaso_llegada_id,
        ${comisionImplicitaSql(emparejadosParam)} AS comision_implicita
      FROM transactions t ${valuationJoins(closesTzParam)}
      WHERE t.id = ANY(ARRAY(SELECT id FROM base))
    ),
    filtered AS (
      SELECT t.* FROM valued t
      ${ranged ? `WHERE ${range.join(' AND ')}` : ''}
    ),
    -- Filas que se ven (#371): agrupando, sin las comisiones cuya operación
    -- también está en la vista (van dentro de ella).
    visible AS (
      SELECT t.* FROM filtered t
      ${grouped ? `WHERE NOT EXISTS (
        SELECT 1 FROM fee_parent fp JOIN filtered p ON p.id = fp.parent_id WHERE fp.fee_id = t.id)` : ''}
    )`;
  return { ctes, params: all, tzParam: closesTzParam };
}

/**
 * Total y flujos sobre todo lo filtrado (los mismos CTEs que la página, #366):
 * entradas y salidas por separado, en ambas monedas. El recuento es de filas
 * visibles (#371); los flujos, de todo lo filtrado. Una fila: CTE `totals`.
 */
const TOTALS_CTES = `
    fx AS (SELECT f.*, ${usdPerEurSql('f.timestamp')} AS usd_per_eur FROM filtered f WHERE f.flow_direction IS NOT NULL AND f.value_eur IS NOT NULL),
    totals AS (
      SELECT
        (SELECT COUNT(*) FROM visible)::int AS total,
        COALESCE(SUM(value_eur) FILTER (WHERE flow_direction = 'in'), 0)::float  AS in_eur,
        COALESCE(SUM(value_eur) FILTER (WHERE flow_direction = 'out'), 0)::float AS out_eur,
        COALESCE(SUM(value_eur * usd_per_eur) FILTER (WHERE flow_direction = 'in'), 0)::float  AS in_usd,
        COALESCE(SUM(value_eur * usd_per_eur) FILTER (WHERE flow_direction = 'out'), 0)::float AS out_usd,
        COUNT(*) FILTER (WHERE usd_per_eur IS NULL)::int AS sin_tipo_usd
      FROM fx
    )`;

/** Columnas de totales que `historyRowsSql` añade a cada fila con `withTotals`. */
export const TOTALS_COLUMNS = ['total', 'in_eur', 'out_eur', 'in_usd', 'out_usd', 'sin_tipo_usd'] as const;

/** Solo los totales (página vacía): una fila con TOTALS_COLUMNS. */
export function historyTotalsSql(
  f: Filters, tz: string, grouped = false, emparejados = '{}',
): { sql: string; params: unknown[] } {
  const { ctes, params } = filteredValuedCtes(f, tz, grouped, undefined, emparejados);
  return { sql: `WITH ${ctes}, ${TOTALS_CTES} SELECT * FROM totals`, params };
}

/**
 * SQL y parámetros de las filas filtradas y ordenadas. Con `page`, añade
 * LIMIT/OFFSET como parámetros; sin él devuelve todas (para un cursor). Con
 * `withTotals` (#738), cada fila trae además las columnas TOTALS_COLUMNS, de
 * modo que el listado saca página y totales de una sola valoración.
 */
export function historyRowsSql(
  f: Filters, tz: string, page?: { limit: number; offset: number }, grouped = false, onlyId?: string, emparejados = '{}',
  withTotals = false,
): { sql: string; params: unknown[] } {
  const { ctes, params, tzParam } = filteredValuedCtes(f, tz, grouped, onlyId, emparejados);
  const all = [...params];
  let paging = '';
  if (page) {
    all.push(page.limit, page.offset);
    paging = `LIMIT $${all.length - 1} OFFSET $${all.length}`;
  }
  const sql = `
    WITH ${ctes},
    ordered AS (
      SELECT t.* FROM visible t
      ${buildHistoryOrderBy(f.sort, f.dir)}
      ${paging}
    )${grouped ? `,
    ${feeValuedCte(tzParam, 'ordered')}` : ''}${withTotals ? `,
    ${TOTALS_CTES}` : ''}
    SELECT ${ROW_COLUMNS},
      ${grouped ? GROUPED_FEES_COLUMN : `'[]'::json AS grouped_fees`},
      ${usdPerEurSql('t.timestamp')} AS usd_per_eur
      ${withTotals ? ', tot.total, tot.in_eur, tot.out_eur, tot.in_usd, tot.out_usd, tot.sin_tipo_usd' : ''}
    FROM ordered t
    ${withTotals ? 'CROSS JOIN totals tot' : ''}
    JOIN wallets w ON w.id = t.wallet_id
    LEFT JOIN wallets dw ON dw.id = t.destination_wallet_id
    LEFT JOIN transactions lt ON lt.id = t.linked_tx_id
    LEFT JOIN transactions st ON st.id = t.traspaso_salida_id
    LEFT JOIN wallets sw ON sw.id = st.wallet_id
    LEFT JOIN csv_imports ci ON ci.id = t.import_id
    LEFT JOIN fee_parent fps ON fps.fee_id = t.id
    ${buildHistoryOrderBy(f.sort, f.dir)}`;
  return { sql, params: all };
}
