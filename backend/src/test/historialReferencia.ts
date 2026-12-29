import type { Pool } from 'pg';
import { usdPerEurSql } from '../modules/fiat/displayCurrency';
import { buildHistoryOrderBy, buildHistoryWhere, HistoryFilters, historyQuerySchema } from '../modules/history/listFilters';
import {
  comisionImplicitaSql, emparejadoSql, flowDirection, llegadaSql, VALUATION_COLUMNS,
} from '../modules/history/valuationSql';
import { FEE_PARENT_CTES, GROUPED_FEES_COLUMN } from '../modules/history/feeGrouping';
import { groupingEnabled } from '../modules/history/historyQuery';
import { cargarDepositosEmparejados, emparejadosJson } from '../modules/fifo/depositosEmparejados';

// Referencia congelada del listado del Historial ANTES de #738 (dos consultas,
// agregados y cruces de precios sobre las tablas enteras). Los tests de #738
// comprueban que el listado nuevo da exactamente lo mismo. No se usa en producción.

const REF_CTES = `
  val_lots AS (
    SELECT open_transaction_id AS tx_id, asset,
      SUM(price_per_unit_eur * quantity_original - fee_eur) AS value_eur,
      SUM(fee_eur) AS fee_eur,
      SUM(quantity_original) AS qty
    FROM fifo_lots WHERE NOT por_deficit GROUP BY open_transaction_id, asset
  ),
  val_cons AS (
    SELECT c.consuming_transaction_id AS tx_id, l.asset,
      SUM(c.proceeds_eur) AS value_eur,
      SUM(c.quantity_consumed) AS qty
    FROM fifo_lot_consumptions c JOIN fifo_lots l ON l.id = c.lot_id
    WHERE c.fiscal_event_type <> 'NONE'
    GROUP BY c.consuming_transaction_id, l.asset
  )`;

function refJoins(tzParam: string): string {
  const localDay = `(t.timestamp AT TIME ZONE ${tzParam})::date`;
  const utcDay = `(t.timestamp AT TIME ZONE 'UTC')::date`;
  return `
    LEFT JOIN val_lots vl  ON vl.tx_id = t.id AND vl.asset = t.asset
    LEFT JOIN val_cons vc  ON vc.tx_id = t.id AND vc.asset = t.asset
    LEFT JOIN val_cons vcf ON vcf.tx_id = t.id AND vcf.asset = t.fee_asset
      AND t.fee_asset <> t.asset AND t.fee_asset IS DISTINCT FROM t.cost_asset
    LEFT JOIN price_close_daily cm   ON cm.asset = t.asset AND cm.timezone = ${tzParam} AND cm.close_date = ${localDay} AND cm.price_eur > 0
    LEFT JOIN price_cache pc         ON pc.asset = t.asset AND pc.price_date = ${utcDay} AND pc.price_eur > 0
    LEFT JOIN price_close_daily cmf  ON cmf.asset = t.fee_asset AND cmf.timezone = ${tzParam} AND cmf.close_date = ${localDay} AND cmf.price_eur > 0
    LEFT JOIN price_cache pcf        ON pcf.asset = t.fee_asset AND pcf.price_date = ${utcDay} AND pcf.price_eur > 0`;
}

function refCtes(f: HistoryFilters, tz: string, grouped: boolean, emparejados: string) {
  const built = buildHistoryWhere(f, tz);
  const all = [...built.params, tz];
  const tzParam = `$${all.length}`;
  all.push(emparejados);
  const emparejadosParam = `$${all.length}`;
  const emparejado = emparejadoSql(emparejadosParam);
  const where = built.where;
  const ranged = f.value_min !== undefined || f.value_max !== undefined;
  const display = f.currency === 'USD' ? `t.value_eur * (${usdPerEurSql('t.timestamp')})` : 't.value_eur';
  const range: string[] = [];
  if (f.value_min !== undefined) { all.push(f.value_min); range.push(`${display} >= $${all.length}`); }
  if (f.value_max !== undefined) { all.push(f.value_max); range.push(`${display} <= $${all.length}`); }
  const ctes = `
    ${REF_CTES},
    valued AS (
      SELECT t.*, ${VALUATION_COLUMNS}, ${flowDirection(emparejado)},
        ${emparejado} AS traspaso_salida_id,
        ${llegadaSql(emparejadosParam)} AS traspaso_llegada_id,
        ${comisionImplicitaSql(emparejadosParam)} AS comision_implicita
      FROM transactions t ${refJoins(tzParam)}
      ${where}
    ),
    filtered AS (
      SELECT t.* FROM valued t
      ${ranged ? `WHERE ${range.join(' AND ')}` : ''}
    ),
    ${FEE_PARENT_CTES},
    fee_valued AS (
      SELECT t.id, t.asset, t.amount, t.timestamp, fp.parent_id, ${VALUATION_COLUMNS}
      FROM transactions t
      JOIN fee_parent fp ON fp.fee_id = t.id AND fp.parent_id IS NOT NULL
      ${refJoins(tzParam)}
    ),
    visible AS (
      SELECT t.* FROM filtered t
      ${grouped ? `WHERE NOT EXISTS (
        SELECT 1 FROM fee_parent fp JOIN filtered p ON p.id = fp.parent_id WHERE fp.fee_id = t.id)` : ''}
    )`;
  return { ctes, params: all };
}

// Columnas de la fila que no dependen de la valoración las trae t.*; aquí
// basta lo que el listado expone de la valoración y la agrupación.
const columnas = (grouped: boolean) => `t.id, t.value_eur, t.value_source, t.fee_value_eur, t.fee_value_source,
  t.traspaso_salida_id, t.traspaso_llegada_id, t.comision_implicita,
  ${grouped ? GROUPED_FEES_COLUMN : `'[]'::json AS grouped_fees`},
  ${usdPerEurSql('t.timestamp')} AS usd_per_eur`;

export interface ListadoReferencia {
  filas: Record<string, unknown>[];
  total: number;
  flows: { EUR: { entradas: number; salidas: number }; USD: { entradas: number; salidas: number } | null };
}

/** El listado de antes de #738: página (valoración completa) y totales (otra valoración). */
export async function listadoReferencia(pool: Pool, query: Record<string, unknown>, tz: string): Promise<ListadoReferencia> {
  const f = historyQuerySchema.parse(query);
  const grouped = groupingEnabled(f);
  const emparejados = emparejadosJson(await cargarDepositosEmparejados(pool));
  const a = refCtes(f, tz, grouped, emparejados);
  const params = [...a.params, f.limit, f.offset];
  const filas = (await pool.query(
    `WITH ${a.ctes}, ordered AS (
       SELECT t.* FROM visible t ${buildHistoryOrderBy(f.sort, f.dir)} LIMIT $${params.length - 1} OFFSET $${params.length})
     SELECT ${columnas(grouped)} FROM ordered t ${buildHistoryOrderBy(f.sort, f.dir)}`, params)).rows;
  const b = refCtes(f, tz, grouped, emparejados);
  const s = (await pool.query(
    `WITH ${b.ctes},
     fx AS (SELECT f.*, ${usdPerEurSql('f.timestamp')} AS usd_per_eur FROM filtered f WHERE f.flow_direction IS NOT NULL AND f.value_eur IS NOT NULL)
     SELECT
       (SELECT COUNT(*) FROM visible)::int AS total,
       COALESCE(SUM(value_eur) FILTER (WHERE flow_direction = 'in'), 0)::float  AS in_eur,
       COALESCE(SUM(value_eur) FILTER (WHERE flow_direction = 'out'), 0)::float AS out_eur,
       COALESCE(SUM(value_eur * usd_per_eur) FILTER (WHERE flow_direction = 'in'), 0)::float  AS in_usd,
       COALESCE(SUM(value_eur * usd_per_eur) FILTER (WHERE flow_direction = 'out'), 0)::float AS out_usd,
       COUNT(*) FILTER (WHERE usd_per_eur IS NULL)::int AS sin_tipo_usd
     FROM fx`, b.params)).rows[0];
  return {
    filas, total: s.total,
    flows: {
      EUR: { entradas: s.in_eur, salidas: s.out_eur },
      USD: s.sin_tipo_usd > 0 ? null : { entradas: s.in_usd, salidas: s.out_usd },
    },
  };
}
