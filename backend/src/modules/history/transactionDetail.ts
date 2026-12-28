import type { QueryResultRow } from 'pg';
import { historyExportSchema } from './listFilters';
import { historyRowsSql } from './historyQuery';
import { INCOME_TYPES } from './operationGroups';
import { originalRowsTable } from '../csv/originalRows';
import { consumptionRole, feePaymentEffect } from './consumptionRole';
import { getEventosAnio } from '../fiscal/eventosAnio';
import { getLogicalLots } from './logicalLots';
import { cargarDepositosEmparejados, emparejadosJson } from '../fifo/depositosEmparejados';

/** Saltos máximos al seguir la cadena de un lote (#556): un lote real rara vez pasa de unos pocos traslados. */
const MAX_CHAIN_DEPTH = 50;

/** Máximo de filas originales en el detalle (una orden real llega a decenas). */
const MAX_ORIGINAL_ROWS = 1000;

// Detalle de una transacción del Historial (#373): la fila valorada (igual que
// en el listado), su trazabilidad FIFO en ambos sentidos (de dónde salen sus
// unidades y adónde van), el archivo de origen y cuántas filas suyas agrupa,
// los datos on-chain con enlaces al explorador y los años fiscales afectados.
// Las filas originales del CSV se guardan desde #374; en importaciones
// anteriores solo hay hashes y se cuentan.

/** Lo mínimo para consultar: el `db` de la app, un Pool o un cliente. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: QueryResultRow[] | any[] }> };

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/**
 * URL del explorador a partir de la plantilla de la red. Las redes pueden ser
 * personalizadas (dato del usuario): solo se aceptan plantillas http(s) y el
 * valor se codifica, así que un hash o una dirección no pueden inyectar nada.
 */
export function explorerUrl(template: string | null, placeholder: '{tx_hash}' | '{address}', value: string | null): string | null {
  if (!template || !value || !template.includes(placeholder)) return null;
  if (!/^https?:\/\/[^\s]+$/i.test(template)) return null;
  const url = template.replace(placeholder, encodeURIComponent(value));
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}


export async function getTransactionDetail(db: Queryable, id: string, tz: string) {
  const defaults = historyExportSchema.parse({});
  // Si es la llegada de un traspaso (#681), su salida: el detalle lo explica.
  const emparejados = emparejadosJson(await cargarDepositosEmparejados(db));
  const row = historyRowsSql(defaults, tz, undefined, true, id, emparejados);
  const tx = (await db.query(row.sql, row.params)).rows[0];
  if (!tx) return null;

  // La otra punta del traspaso (#693): la salida de una llegada o la llegada de una salida.
  const parejaId: string | null = tx.traspaso_salida_id ?? tx.traspaso_llegada_id ?? null;
  const [consumed, opened, origin, raw, chain, pareja] = await Promise.all([
    // De dónde salen sus unidades: lotes que consume esta operación.
    db.query(
      `SELECT c.id, l.id AS lot_id, l.asset, l.opened_at, l.price_per_unit_eur, l.por_deficit,
         c.quantity_consumed, c.cost_basis_consumed_eur, c.proceeds_eur, c.gain_loss_eur,
         c.fiscal_event_type, c.consumed_at,
         o.id AS origin_id, o.operation_type AS origin_type, o.timestamp AS origin_timestamp,
         w.name AS wallet_name
       FROM fifo_lot_consumptions c
       JOIN fifo_lots l ON l.id = c.lot_id
       JOIN transactions o ON o.id = l.open_transaction_id
       JOIN wallets w ON w.id = l.wallet_id
       WHERE c.consuming_transaction_id = $1
       ORDER BY l.opened_at, l.created_at`, [id]),
    // Adónde van: lotes que abre esta operación y, si es un traslado o una
    // reubicación, el lote del que salen (origin_lot_id, #544) y quién lo abrió.
    db.query(
      `SELECT l.id, l.asset, l.quantity_original, l.quantity_remaining, l.price_per_unit_eur, l.fee_eur,
         l.opened_at, l.is_closed, l.origin_lot_id, w.name AS wallet_name,
         o.id AS origin_id, o.operation_type AS origin_type, o.timestamp AS origin_timestamp
       FROM fifo_lots l JOIN wallets w ON w.id = l.wallet_id
       LEFT JOIN fifo_lots sl ON sl.id = l.origin_lot_id
       LEFT JOIN transactions o ON o.id = sl.open_transaction_id
       WHERE l.open_transaction_id = $1 AND NOT l.por_deficit
       ORDER BY l.created_at`, [id]),
    db.query(`SELECT id, filename, exchange, imported_at FROM csv_imports WHERE id = $1`, [tx.import_id]),
    // Filas del archivo que agrupa (p. ej. los fills parciales de una orden).
    db.query(
      `SELECT count(*)::int AS n,
         (SELECT COALESCE(json_agg(o.original_row), '[]'::json) FROM (
            SELECT original_row FROM raw_transactions
            WHERE transaction_id = $1 AND original_row IS NOT NULL LIMIT ${MAX_ORIGINAL_ROWS}) o) AS originals
       FROM raw_transactions WHERE transaction_id = $1`, [id]),
    db.query(
      `SELECT t.tx_hash, t.counterparty_address, n.name AS network, n.explorer_url, n.explorer_tx_url
       FROM transactions t LEFT JOIN networks n ON n.id = t.counterparty_network_id
       WHERE t.id = $1`, [id]),
    parejaId
      ? db.query(
        `SELECT t.id, t.operation_type, t.timestamp, t.amount, t.asset, w.name AS wallet_name
         FROM transactions t JOIN wallets w ON w.id = t.wallet_id WHERE t.id = $1`, [parejaId])
      : Promise.resolve({ rows: [] }),
  ]);

  // Lotes que abre la operación y lotes que consume: su cadena y su lote lógico (#556).
  const lotIds = opened.rows.map(l => l.id as string);
  // La parte sin lote (#709) no tiene cadena ni vida: no hay compra detrás.
  const consumedLotIds = [...new Set(consumed.rows.filter(c => !c.por_deficit).map(c => c.lot_id as string))];

  // Cadena real de cada lote (#556): de la compra que lo abrió a él, siguiendo
  // origin_lot_id por cada traslado o reubicación, con la profundidad acotada.
  const chainIds = [...new Set([...consumedLotIds, ...lotIds])];
  const chainRows = chainIds.length ? (await db.query(
    `WITH RECURSIVE cadena AS (
       SELECT l.id AS start_id, l.id, l.origin_lot_id, 0 AS depth FROM fifo_lots l WHERE l.id = ANY($1::uuid[])
       UNION ALL
       SELECT c.start_id, p.id, p.origin_lot_id, c.depth + 1
       FROM cadena c JOIN fifo_lots p ON p.id = c.origin_lot_id
       WHERE c.depth < $2
     )
     SELECT c.start_id, c.depth, l.id AS lot_id, l.quantity_original, w.name AS wallet_name,
       t.id AS tx_id, t.operation_type, t.timestamp, l.origin_lot_id, l.wallet_id, t.destination_wallet_id
     FROM cadena c JOIN fifo_lots l ON l.id = c.id
     JOIN wallets w ON w.id = l.wallet_id
     JOIN transactions t ON t.id = l.open_transaction_id
     ORDER BY c.start_id, c.depth DESC`, [chainIds, MAX_CHAIN_DEPTH])).rows : [];
  /** De la operación que abrió el primer lote al propio lote, en orden. */
  const chains = new Map<string, QueryResultRow[]>();
  for (const r of chainRows) chains.set(r.start_id, [...(chains.get(r.start_id) ?? []), r]);
  const chainOf = (lotId: string) => (chains.get(lotId) ?? []).map(r => ({
    lot_id: r.lot_id, wallet_name: r.wallet_name, quantity: num(r.quantity_original),
    transaction_id: r.tx_id, operation_type: r.operation_type, timestamp: r.timestamp,
    // Cómo llegó el lote a su wallet: abierto ahí (compra, rendimiento…), por un
    // traspaso a esa wallet o reubicado por el FIFO global (#476) desde otra.
    kind: !r.origin_lot_id ? 'origen' : r.wallet_id === r.destination_wallet_id ? 'traspaso' : 'reubicacion',
  }));
  // Años fiscales: los de sus eventos con ganancia o pérdida (también los no
  // computables, #708, que el desglose marca con `noComputable`), y el de la propia
  // operación si es un rendimiento (staking, intereses…).
  const fiscalYears = (await db.query(
    `SELECT DISTINCT EXTRACT(YEAR FROM c.consumed_at AT TIME ZONE $2)::int AS y
     FROM fifo_lot_consumptions c WHERE c.consuming_transaction_id = $1 AND c.fiscal_event_type <> 'NONE'`, [id, tz])).rows.map(r => Number(r.y));
  const years = new Set<number>(fiscalYears);

  // Desglose fiscal (#556) con la misma lógica que Fiscal: valor y gastos de
  // transmisión y de adquisición de cada consumo con efecto fiscal.
  const events = (await Promise.all(fiscalYears.map(y => getEventosAnio(y, id)))).flatMap(r => r.fiscalEvents);
  if ((INCOME_TYPES as readonly string[]).includes(tx.operation_type)) {
    years.add(Number((await db.query(`SELECT EXTRACT(YEAR FROM $1::timestamptz AT TIME ZONE $2)::int AS y`, [tx.timestamp, tz])).rows[0].y));
  }

  const fiscal = consumed.rows.filter(c => c.fiscal_event_type !== 'NONE');
  // Activos que el último recálculo valoró sin precio de mercado (#706).
  const sinPrecio = (await db.query(
    `SELECT asset FROM fifo_sin_precio WHERE transaction_id = $1 ORDER BY asset`, [id])).rows.map(r => String(r.asset));
  // Lotes insuficientes en el último recálculo (#709), por activo. La parte sin
  // efecto fiscal (el principal de una devolución de margen, #847) va aparte
  // y no decide si el resto se computó con coste 0.
  const deficits = (await db.query(
    `SELECT asset, SUM(missing) AS missing,
            COALESCE(SUM(missing) FILTER (WHERE efecto_fiscal = 'ninguno'), 0) AS sin_efecto,
            COALESCE(bool_and(efecto_fiscal = 'coste_cero') FILTER (WHERE efecto_fiscal <> 'ninguno'), FALSE) AS coste_cero,
            bool_or(efecto_fiscal = 'sin_computar') AS sin_computar
     FROM fifo_shortfalls WHERE transaction_id = $1 GROUP BY asset ORDER BY asset`, [id])).rows;
  // Lotes lógicos (#556): uno por compra original, con sus traspasos fundidos.
  const logicalLots = await getLogicalLots(db, chainIds);
  const usedTwins = new Set<string>();
  const c0 = chain.rows[0] ?? {};
  return {
    transaction: tx,
    fifo: {
      consumed: consumed.rows.map(c => {
        // Papel en esta operación y adónde van las unidades si se trasladan (#405)
        // o se reubican por el FIFO global (#476).
        // Lote que abre esta misma operación a partir del consumido (origin_lot_id)
        // con su misma cantidad: adónde va lo trasladado o reubicado. Uno a uno:
        // dos consumos iguales del mismo lote no pueden ir al mismo lote abierto.
        const twin = c.fiscal_event_type === 'NONE'
          ? opened.rows.find(l => !usedTwins.has(l.id) && l.origin_lot_id === c.lot_id
              && Math.abs(Number(l.quantity_original) - Number(c.quantity_consumed)) < 1e-12)
          : undefined;
        if (twin) usedTwins.add(twin.id);
        const fee = { consumedAsset: c.asset, feeAsset: tx.fee_asset ?? null, costAsset: tx.cost_asset ?? null };
        let role = consumptionRole(tx.operation_type, tx.asset, c.fiscal_event_type, fee);
        // En un traspaso, la comisión de red pagada con un lote de otra wallet
        // (FIFO global) reubica la misma cantidad a esa wallet (#556): no es
        // parte de lo traspasado, aunque el tipo de la operación sea un traslado.
        if (role === 'traslado' && twin && tx.destination_wallet_name && twin.wallet_name !== tx.destination_wallet_name) role = 'reubicacion';
        // Devolución de margen con el FIFO global (#476): lo consumido de un lote de
        // otra wallet se recrea en la del préstamo. Es una reubicación y no parte
        // del principal devuelto (#828).
        if (role === 'devolucion_margen' && twin && twin.wallet_name !== c.wallet_name) role = 'reubicacion';
        // Con «Sumar al coste» (#532) la comisión de red sale sin efecto fiscal y
        // sin lote propio: un consumo sin lote abierto en un traspaso con comisión.
        if (role === 'traslado' && !twin && opened.rows.length > 0 && tx.fee_asset === c.asset && Number(tx.fee_amount) > 0) role = 'comision_red';
        const relocatedTo = role === 'reubicacion' ? twin?.wallet_name ?? null : null;
        return {
          id: c.id, lot_id: c.lot_id, asset: c.asset, wallet_name: c.wallet_name,
          origin: { id: c.origin_id, operation_type: c.origin_type, timestamp: c.origin_timestamp },
          opened_at: c.opened_at, quantity: num(c.quantity_consumed), cost_eur: num(c.cost_basis_consumed_eur),
          proceeds_eur: num(c.proceeds_eur), gain_loss_eur: num(c.gain_loss_eur), fiscal_event_type: c.fiscal_event_type,
          role,
          // Parte sin lote computada con coste 0 (#709, opción prudente).
          sin_lote: c.por_deficit === true,
          // Pago de comisión (#669): qué pasa con su valor, con la regla de Fiscal y el PDF.
          fee_payment: role === 'comision' ? feePaymentEffect(tx.operation_type, tx.asset, fee) : null,
          destination_name: role === 'reubicacion' ? relocatedTo : tx.destination_wallet_name ?? null,
          // Cadena del lote consumido (#556): de dónde vienen sus unidades.
          lot: { chain: chainOf(c.lot_id) },
        };
      }),
      totals: {
        cost_eur: fiscal.reduce((s, c) => s + Number(c.cost_basis_consumed_eur), 0),
        proceeds_eur: fiscal.reduce((s, c) => s + Number(c.proceeds_eur), 0),
        gain_loss_eur: fiscal.reduce((s, c) => s + Number(c.gain_loss_eur), 0),
      },
      opened: opened.rows.map(l => ({
        id: l.id, asset: l.asset, wallet_name: l.wallet_name, opened_at: l.opened_at, is_closed: l.is_closed,
        quantity_original: num(l.quantity_original), quantity_remaining: num(l.quantity_remaining),
        price_per_unit_eur: num(l.price_per_unit_eur), fee_eur: num(l.fee_eur),
        // Operación que abrió el lote de origen de un traslado (#405); null si el lote nace aquí.
        source: l.origin_id ? { id: l.origin_id, operation_type: l.origin_type, timestamp: l.origin_timestamp } : null,
        chain: chainOf(l.id),
      })),
    },
    origin: {
      import: origin.rows[0] ?? null,
      source_rows: Number(raw.rows[0]?.n ?? 0),
      // Filas tal como venían en el CSV (#374); null si se importó antes.
      original_rows: (raw.rows[0]?.originals ?? []).length > 0
        ? originalRowsTable(origin.rows[0]?.exchange ?? null, raw.rows[0].originals)
        : null,
    },
    onchain: {
      tx_hash: c0.tx_hash ?? null,
      address: c0.counterparty_address ?? null,
      network: c0.network ?? null,
      tx_url: explorerUrl(c0.explorer_tx_url ?? null, '{tx_hash}', c0.tx_hash ?? null),
      address_url: explorerUrl(c0.explorer_url ?? null, '{address}', c0.counterparty_address ?? null),
    },
    // Traspaso emparejado (#693): `rol` es el de esta operación; `con` es la otra punta.
    traspaso: pareja.rows[0] ? {
      rol: tx.traspaso_salida_id ? 'llegada' : 'salida',
      comision_implicita: num(tx.comision_implicita) ?? 0,
      con: {
        id: pareja.rows[0].id, operation_type: pareja.rows[0].operation_type, timestamp: pareja.rows[0].timestamp,
        amount: num(pareja.rows[0].amount), asset: pareja.rows[0].asset, wallet_name: pareja.rows[0].wallet_name,
      },
    } : null,
    fiscal_years: [...years].sort(),
    sin_precio: sinPrecio,
    lotes_insuficientes: deficits.map(d => ({ asset: String(d.asset), missing: Number(d.missing), sin_efecto: Number(d.sin_efecto), coste_cero: d.coste_cero === true, sin_computar: d.sin_computar === true })),
    lots: logicalLots,
    fiscal: events.map(e => ({
      consumption_id: e.eventId, asset: e.activoTransmitido, quantity: e.cantidadTransmitida,
      // Sin fecha si es la parte sin lote (#709).
      acquired_at: e.fechaAdquisicion || null,
      transmission_eur: e.valorTransmisionEur, transmission_fees_eur: e.gastosTransmisionEur,
      acquisition_eur: e.valorAdquisicionEur, acquisition_fees_eur: e.gastosAdquisicionEur,
      gain_loss_eur: e.gananciaPerdidaEur,
      // Pérdida no computable (#708): el resultado es real, pero en Fiscal no resta.
      no_computable: e.noComputable,
    })),
  };
}
