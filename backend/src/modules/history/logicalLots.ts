import type { QueryResultRow } from 'pg';
import { consumptionRole, feePaymentEffect, type ConsumptionRole, type FeePaymentEffect } from './consumptionRole';

// Lote lógico del detalle (#556): lo que el usuario entiende por «lote» es lo
// que adquirió una compra (o un rendimiento…). El motor FIFO, al traspasar,
// cierra el lote de origen con un consumo sin efecto fiscal y abre lotes hijos
// con origin_lot_id; al reubicar por el FIFO global, igual. Aquí se funde todo
// el árbol de una raíz en un solo lote: dónde siguen sus unidades sin usar, su
// recorrido (traspasos y reubicaciones) y sus usos de verdad (con efecto
// fiscal, o salidas sin efecto como devolver un préstamo de margen o una
// comisión de red sumada al coste). Un traspaso no usa el lote: lo cambia de sitio.

/** Saltos máximos al recorrer un árbol de lotes: acota la recursión. */
export const MAX_LOT_DEPTH = 50;

/** Lote físico del árbol, con la operación que lo abrió. */
export interface TreeLot {
  id: string;
  root_id: string;
  origin_lot_id: string | null;
  asset: string;
  quantity_original: number;
  quantity_remaining: number;
  opened_at: string;
  wallet_id: string;
  wallet_name: string;
  tx_id: string;
  operation_type: string;
  timestamp: string;
  /** Wallet de destino de la operación que abrió el lote (en un traspaso). */
  destination_wallet_id: string | null;
  /** Cantidad de la operación que abrió el lote: en un traspaso, lo traspasado. */
  tx_amount: number;
  created_at: string;
}

/** Consumo de un lote del árbol. */
export interface TreeConsumption {
  id: string;
  lot_id: string;
  tx_id: string;
  operation_type: string;
  tx_asset: string | null;
  timestamp: string;
  tx_wallet_name: string | null;
  quantity: number;
  gain_loss_eur: number | null;
  fiscal_event_type: 'GAIN' | 'LOSS' | 'NONE' | 'NO_COMPUTABLE';
  destination_name: string | null;
  fee_asset: string | null;
  cost_asset: string | null;
  lot_asset: string;
}

export interface RouteStep {
  transaction_id: string;
  operation_type: string;
  timestamp: string;
  /** origen: abre el lote; traspaso: a la wallet de destino; reubicacion: FIFO global. */
  kind: 'origen' | 'traspaso' | 'reubicacion';
  from_wallet: string | null;
  to_wallet: string;
  quantity: number;
}

export interface LotUseAgg {
  transaction_id: string;
  operation_type: string;
  tx_asset: string | null;
  timestamp: string;
  tx_wallet_name: string | null;
  quantity: number;
  gain_loss_eur: number | null;
  fiscal_event_type: 'GAIN' | 'LOSS' | 'NONE' | 'NO_COMPUTABLE';
  role: ConsumptionRole;
  /** Pago de comisión (#669): qué pasa con su valor; null en otro papel. */
  fee_payment: FeePaymentEffect | null;
  destination_name: string | null;
}

export interface LogicalLot {
  root_lot_id: string;
  /** Todos los lotes físicos del árbol: los botones del diagrama llevan a su lote lógico. */
  lot_ids: string[];
  asset: string;
  /** Fecha de adquisición: la de la raíz, que conservan los traspasos. */
  acquired_at: string;
  origin: { transaction_id: string; operation_type: string; timestamp: string; wallet_name: string };
  quantity: number;
  /** Dónde siguen las unidades sin usar, de más a menos. */
  remaining_by_wallet: { wallet_name: string; quantity: number }[];
  remaining: number;
  /** Usado de verdad: con efecto fiscal o salida sin efecto; nunca un traspaso o una reubicación. */
  used: number;
  route: RouteStep[];
  uses: LotUseAgg[];
  /** Adquirido = sin usar + usado, salvo redondeo. */
  consistent: boolean;
}

const EPS = 1e-9;

/**
 * Tipo de cada lote hijo: traspaso si está en la wallet de destino de su
 * operación y forma parte de lo traspasado; si no, reubicación del FIFO global.
 * En un traspaso cuya comisión se paga con un lote de la propia wallet de
 * destino, el motor reubica primero (al consumir la comisión) y traslada
 * después: los últimos hijos creados en destino, hasta la cantidad de la
 * operación, son el traspaso.
 */
function moveKinds(children: readonly TreeLot[]): Map<string, 'traspaso' | 'reubicacion'> {
  const kinds = new Map<string, 'traspaso' | 'reubicacion'>();
  const byTx = new Map<string, TreeLot[]>();
  for (const l of children) {
    if (l.wallet_id !== l.destination_wallet_id) { kinds.set(l.id, 'reubicacion'); continue; }
    byTx.set(l.tx_id, [...(byTx.get(l.tx_id) ?? []), l]);
  }
  for (const lots of byTx.values()) {
    let left = lots[0].tx_amount;
    for (const l of [...lots].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())) {
      const moved = left > EPS;
      kinds.set(l.id, moved ? 'traspaso' : 'reubicacion');
      if (moved) left -= l.quantity_original;
    }
  }
  return kinds;
}

/** Funde el árbol de una raíz en su lote lógico. Pura: los datos llegan ya leídos. */
export function aggregateLogicalLot(rootId: string, lots: readonly TreeLot[], consumptions: readonly TreeConsumption[]): LogicalLot | null {
  const tree = lots.filter(l => l.root_id === rootId);
  const root = tree.find(l => l.id === rootId);
  if (!root) return null;
  const byId = new Map(tree.map(l => [l.id, l]));

  // Dónde siguen las unidades sin usar.
  const where = new Map<string, { wallet_name: string; quantity: number }>();
  for (const l of tree) {
    if (l.quantity_remaining <= EPS) continue;
    const w = where.get(l.wallet_id) ?? { wallet_name: l.wallet_name, quantity: 0 };
    w.quantity += l.quantity_remaining;
    where.set(l.wallet_id, w);
  }
  const remaining_by_wallet = [...where.values()].sort((a, b) => b.quantity - a.quantity);
  const remaining = remaining_by_wallet.reduce((s, w) => s + w.quantity, 0);

  // Recorrido: la raíz y cada lote hijo, agrupados por operación, tipo y destino.
  const route: RouteStep[] = [{
    transaction_id: root.tx_id, operation_type: root.operation_type, timestamp: root.timestamp,
    kind: 'origen', from_wallet: null, to_wallet: root.wallet_name, quantity: root.quantity_original,
  }];
  const children = tree.filter(x => x.id !== rootId);
  const kinds = moveKinds(children);
  const steps = new Map<string, RouteStep>();
  for (const l of [...children].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())) {
    const parent = l.origin_lot_id ? byId.get(l.origin_lot_id) : undefined;
    const kind = kinds.get(l.id) ?? 'reubicacion';
    const key = `${l.tx_id}|${kind}|${parent?.wallet_id ?? ''}|${l.wallet_id}`;
    const prev = steps.get(key);
    if (prev) { prev.quantity += l.quantity_original; continue; }
    const step: RouteStep = {
      transaction_id: l.tx_id, operation_type: l.operation_type, timestamp: l.timestamp,
      kind, from_wallet: parent?.wallet_name ?? null, to_wallet: l.wallet_name, quantity: l.quantity_original,
    };
    steps.set(key, step);
    route.push(step);
  }

  // Usos: consumos con efecto fiscal y salidas sin efecto que no abren lote hijo.
  // Un mismo consumo repartido entre varios lotes del árbol suma en una línea.
  const uses = new Map<string, LotUseAgg>();
  // Un consumo sin efecto que abre un hijo con su cantidad es un traspaso o una
  // reubicación: no es un uso. Uno a uno, para que una comisión sumada al coste
  // igual a lo traspasado del mismo lote no se confunda con él.
  const freeChildren = [...children];
  const takeChild = (c: TreeConsumption) => {
    const i = freeChildren.findIndex(h => h.origin_lot_id === c.lot_id && h.tx_id === c.tx_id && Math.abs(h.quantity_original - c.quantity) <= EPS);
    if (i < 0) return false;
    freeChildren.splice(i, 1);
    return true;
  };
  const noComputables = new Set<string>();
  for (const c of consumptions) {
    if (!byId.has(c.lot_id)) continue;
    if (c.fiscal_event_type === 'NONE' && takeChild(c)) continue;
    const fee = { consumedAsset: c.lot_asset, feeAsset: c.fee_asset, costAsset: c.cost_asset };
    let role = consumptionRole(c.operation_type, c.tx_asset, c.fiscal_event_type, fee);
    // Comisión de red sumada al coste (#532): sale de un traspaso sin abrir lote.
    if (role === 'traslado' && c.fee_asset === c.lot_asset) role = 'comision_red';
    const key = `${c.tx_id}|${role}`;
    if (c.fiscal_event_type === 'NO_COMPUTABLE') noComputables.add(key);
    const prev = uses.get(key);
    if (prev) {
      prev.quantity += c.quantity;
      if (c.gain_loss_eur !== null) prev.gain_loss_eur = (prev.gain_loss_eur ?? 0) + c.gain_loss_eur;
      continue;
    }
    uses.set(key, {
      transaction_id: c.tx_id, operation_type: c.operation_type, tx_asset: c.tx_asset, timestamp: c.timestamp,
      tx_wallet_name: c.tx_wallet_name, quantity: c.quantity, gain_loss_eur: c.gain_loss_eur,
      fiscal_event_type: c.fiscal_event_type, role, destination_name: c.destination_name,
      fee_payment: role === 'comision' ? feePaymentEffect(c.operation_type, c.tx_asset, fee) : null,
    });
  }
  const useList = [...uses.values()].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  // Tipo del uso por su resultado sumado; una pérdida no computable (#708) lo sigue siendo.
  for (const u of useList) {
    if (u.fiscal_event_type === 'NONE') continue;
    const resultado = u.gain_loss_eur ?? 0;
    // Con resultado 0 también: una pérdida sin justificar de un lote de coste 0.
    if (resultado <= 0 && noComputables.has(`${u.transaction_id}|${u.role}`)) u.fiscal_event_type = 'NO_COMPUTABLE';
    else u.fiscal_event_type = resultado < 0 ? 'LOSS' : 'GAIN';
  }
  const used = useList.reduce((s, u) => s + u.quantity, 0);

  const quantity = root.quantity_original;
  return {
    root_lot_id: rootId,
    lot_ids: tree.map(l => l.id),
    asset: root.asset,
    acquired_at: root.opened_at,
    origin: { transaction_id: root.tx_id, operation_type: root.operation_type, timestamp: root.timestamp, wallet_name: root.wallet_name },
    quantity, remaining_by_wallet, remaining, used,
    route, uses: useList,
    consistent: Math.abs(quantity - remaining - used) <= Math.max(1e-8, quantity * 1e-9),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: QueryResultRow[] | any[] }> };

const num = (v: unknown): number => Number(v ?? 0);

/** Lotes lógicos de unos lotes físicos: sube hasta su raíz y funde el árbol entero de cada una. */
export async function getLogicalLots(db: Queryable, lotIds: readonly string[]): Promise<LogicalLot[]> {
  if (lotIds.length === 0) return [];
  // Raíz de cada lote: sube por origin_lot_id hasta un lote sin origen.
  const roots = (await db.query(
    `WITH RECURSIVE sube AS (
       SELECT l.id AS start_id, l.id, l.origin_lot_id, 0 AS depth FROM fifo_lots l WHERE l.id = ANY($1::uuid[])
       UNION ALL
       SELECT s.start_id, p.id, p.origin_lot_id, s.depth + 1
       FROM sube s JOIN fifo_lots p ON p.id = s.origin_lot_id WHERE s.depth < $2
     )
     SELECT DISTINCT ON (start_id) start_id, id AS root_id FROM sube ORDER BY start_id, depth DESC`,
    [lotIds, MAX_LOT_DEPTH])).rows;
  // Orden de las raíces: el de los lotes pedidos.
  const rootOf = new Map(roots.map(r => [r.start_id as string, r.root_id as string]));
  const rootIds = [...new Set(lotIds.map(id => rootOf.get(id)).filter((x): x is string => !!x))];
  if (rootIds.length === 0) return [];

  // Árbol de cada raíz: baja por origin_lot_id.
  const lotRows = (await db.query(
    `WITH RECURSIVE baja AS (
       SELECT l.id, l.id AS root_id, 0 AS depth FROM fifo_lots l WHERE l.id = ANY($1::uuid[])
       UNION ALL
       SELECT h.id, b.root_id, b.depth + 1 FROM fifo_lots h JOIN baja b ON h.origin_lot_id = b.id WHERE b.depth < $2
     )
     SELECT b.root_id, l.id, l.origin_lot_id, l.asset, l.quantity_original, l.quantity_remaining, l.opened_at,
       l.wallet_id, w.name AS wallet_name, t.id AS tx_id, t.operation_type, t.timestamp, t.destination_wallet_id,
       t.amount AS tx_amount, l.created_at
     FROM baja b JOIN fifo_lots l ON l.id = b.id
     JOIN wallets w ON w.id = l.wallet_id
     JOIN transactions t ON t.id = l.open_transaction_id
     ORDER BY b.root_id, b.depth, l.created_at`, [rootIds, MAX_LOT_DEPTH])).rows;
  const lots: TreeLot[] = lotRows.map(r => ({
    id: r.id, root_id: r.root_id, origin_lot_id: r.origin_lot_id, asset: r.asset,
    quantity_original: num(r.quantity_original), quantity_remaining: num(r.quantity_remaining),
    opened_at: r.opened_at, wallet_id: r.wallet_id, wallet_name: r.wallet_name,
    tx_id: r.tx_id, operation_type: r.operation_type, timestamp: r.timestamp, destination_wallet_id: r.destination_wallet_id,
    tx_amount: num(r.tx_amount), created_at: r.created_at,
  }));

  const consRows = (await db.query(
    `SELECT c.id, c.lot_id, c.consuming_transaction_id AS tx_id, t.operation_type, t.asset AS tx_asset, t.timestamp,
       tw.name AS tx_wallet_name, c.quantity_consumed, c.gain_loss_eur, c.fiscal_event_type, dw.name AS destination_name,
       t.fee_asset, t.cost_asset, l.asset AS lot_asset
     FROM fifo_lot_consumptions c
     JOIN fifo_lots l ON l.id = c.lot_id
     JOIN transactions t ON t.id = c.consuming_transaction_id
     JOIN wallets tw ON tw.id = t.wallet_id
     LEFT JOIN wallets dw ON dw.id = t.destination_wallet_id
     WHERE c.lot_id = ANY($1::uuid[])
     ORDER BY c.consumed_at, c.id`, [lots.map(l => l.id)])).rows;
  const consumptions: TreeConsumption[] = consRows.map(r => ({
    id: r.id, lot_id: r.lot_id, tx_id: r.tx_id, operation_type: r.operation_type, tx_asset: r.tx_asset, timestamp: r.timestamp,
    tx_wallet_name: r.tx_wallet_name, quantity: num(r.quantity_consumed),
    gain_loss_eur: r.gain_loss_eur === null ? null : num(r.gain_loss_eur), fiscal_event_type: r.fiscal_event_type,
    destination_name: r.destination_name, fee_asset: r.fee_asset, cost_asset: r.cost_asset, lot_asset: r.lot_asset,
  }));

  return rootIds.map(id => aggregateLogicalLot(id, lots, consumptions)).filter((x): x is LogicalLot => !!x);
}
