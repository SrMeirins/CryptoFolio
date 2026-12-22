import { describe, expect, it } from 'vitest';
import { aggregateLogicalLot, type TreeConsumption, type TreeLot } from './logicalLots';

// Lote lógico (#556): un lote por compra original, con los traspasos y
// reubicaciones del motor FIFO fundidos. Datos sintéticos.

const W = { A: 'wa', B: 'wb', C: 'wc' } as const;
const NAME: Record<string, string> = { wa: 'A', wb: 'B', wc: 'C' };

function lot(id: string, o: Partial<TreeLot> & { wallet_id: string }): TreeLot {
  return {
    id, root_id: 'r', origin_lot_id: null, asset: 'XYZ', quantity_original: 100, quantity_remaining: 0,
    opened_at: '2026-01-01T10:00:00Z', wallet_name: NAME[o.wallet_id], tx_id: `tx-${id}`, operation_type: 'WITHDRAW',
    timestamp: '2026-01-01T12:00:00Z', destination_wallet_id: null, tx_amount: 100, created_at: '2026-01-01T12:00:00Z', ...o,
  };
}

function cons(lotId: string, tx: string, quantity: number, o: Partial<TreeConsumption> = {}): TreeConsumption {
  return {
    id: `${lotId}-${tx}-${quantity}`, lot_id: lotId, tx_id: tx, operation_type: 'WITHDRAW', tx_asset: 'XYZ',
    timestamp: '2026-01-01T12:00:00Z', tx_wallet_name: 'A', quantity, gain_loss_eur: null, fiscal_event_type: 'NONE',
    destination_name: 'B', fee_asset: null, cost_asset: null, lot_asset: 'XYZ', ...o,
  };
}

const compra = (o: Partial<TreeLot> = {}) => lot('r', { wallet_id: W.A, tx_id: 'compra', operation_type: 'BUY', timestamp: '2026-01-01T10:00:00Z', ...o });

describe('aggregateLogicalLot (#556)', () => {
  it('compra en A y traspaso de todo a B el mismo día: un solo lote, 0 % usado y el traspaso en el recorrido', () => {
    // El motor cierra el lote de A con dos consumos sin efecto (98 y 2) y abre dos hijos en B.
    const lots = [
      compra(),
      lot('h1', { wallet_id: W.B, origin_lot_id: 'r', quantity_original: 98, quantity_remaining: 98, tx_id: 'traspaso', destination_wallet_id: W.B }),
      lot('h2', { wallet_id: W.B, origin_lot_id: 'r', quantity_original: 2, quantity_remaining: 2, tx_id: 'traspaso', destination_wallet_id: W.B }),
    ];
    const l = aggregateLogicalLot('r', lots, [cons('r', 'traspaso', 98), cons('r', 'traspaso', 2)])!;
    expect(l.lot_ids.sort()).toEqual(['h1', 'h2', 'r']);
    expect(l.quantity).toBe(100);
    expect(l.remaining_by_wallet).toEqual([{ wallet_name: 'B', quantity: 100 }]);
    expect(l.used).toBe(0);
    expect(l.uses).toEqual([]);
    // Una sola línea por operación, con la cantidad sumada.
    expect(l.route.map(s => [s.transaction_id, s.kind, s.from_wallet, s.to_wallet, s.quantity]))
      .toEqual([['compra', 'origen', null, 'A', 100], ['traspaso', 'traspaso', 'A', 'B', 100]]);
    expect(l.consistent).toBe(true);
  });

  it('cadena de 3 saltos: compra en A, traspaso a B, traspaso a C y venta allí', () => {
    const lots = [
      compra(),
      lot('b', { wallet_id: W.B, origin_lot_id: 'r', tx_id: 't1', destination_wallet_id: W.B, timestamp: '2026-02-01T10:00:00Z' }),
      lot('c', { wallet_id: W.C, origin_lot_id: 'b', quantity_remaining: 60, tx_id: 't2', destination_wallet_id: W.C, timestamp: '2026-03-01T10:00:00Z' }),
    ];
    const venta = cons('c', 'venta', 40, { operation_type: 'SELL', fiscal_event_type: 'GAIN', gain_loss_eur: 12, cost_asset: 'EUR', destination_name: null });
    const l = aggregateLogicalLot('r', lots, [cons('r', 't1', 100), cons('b', 't2', 100), venta])!;
    expect(l.route.map(s => [s.kind, s.to_wallet])).toEqual([['origen', 'A'], ['traspaso', 'B'], ['traspaso', 'C']]);
    expect(l.uses).toEqual([expect.objectContaining({ transaction_id: 'venta', role: 'venta', quantity: 40, gain_loss_eur: 12 })]);
    expect(l.used).toBe(40);
    expect(l.remaining_by_wallet).toEqual([{ wallet_name: 'C', quantity: 60 }]);
    expect(l.consistent).toBe(true);
  });

  it('reparto entre dos wallets: «98 en B, 2 en A»', () => {
    const lots = [
      compra({ quantity_remaining: 2 }),
      lot('h', { wallet_id: W.B, origin_lot_id: 'r', quantity_original: 98, quantity_remaining: 98, tx_id: 'traspaso', destination_wallet_id: W.B }),
    ];
    const l = aggregateLogicalLot('r', lots, [cons('r', 'traspaso', 98)])!;
    expect(l.remaining_by_wallet).toEqual([{ wallet_name: 'B', quantity: 98 }, { wallet_name: 'A', quantity: 2 }]);
    expect(l.used).toBe(0);
  });

  it('la comisión de red sí es un uso; lo traspasado no', () => {
    const lots = [
      compra(),
      lot('h', { wallet_id: W.B, origin_lot_id: 'r', quantity_original: 99.6, quantity_remaining: 99.6, tx_id: 'traspaso', destination_wallet_id: W.B }),
    ];
    const fee = cons('r', 'traspaso', 0.4, { fiscal_event_type: 'GAIN', gain_loss_eur: 0.1, fee_asset: 'XYZ' });
    const l = aggregateLogicalLot('r', lots, [fee, cons('r', 'traspaso', 99.6)])!;
    expect(l.uses).toEqual([expect.objectContaining({ role: 'comision_red', quantity: 0.4 })]);
    expect(l.used).toBeCloseTo(0.4, 12);
    expect(l.consistent).toBe(true);
  });

  it('comisión de red sumada al coste: salida sin efecto fiscal, cuenta como uso', () => {
    const lots = [compra(), lot('h', { wallet_id: W.B, origin_lot_id: 'r', quantity_original: 99, quantity_remaining: 99, tx_id: 'traspaso', destination_wallet_id: W.B })];
    const l = aggregateLogicalLot('r', lots, [cons('r', 'traspaso', 1, { fee_asset: 'XYZ' }), cons('r', 'traspaso', 99)])!;
    expect(l.uses).toEqual([expect.objectContaining({ role: 'comision_red', fiscal_event_type: 'NONE', quantity: 1 })]);
    expect(l.consistent).toBe(true);
  });

  it('reubicación por el FIFO global: va al recorrido, no a los usos', () => {
    // Una venta desde B usa este lote (más antiguo, en A) por el FIFO global: el motor
    // repone en A la misma cantidad desde B, con un hijo de un lote de B. Aquí, el caso
    // simétrico: este lote de A cede 10 a B porque una venta en B usó un lote de A.
    const lots = [compra({ quantity_remaining: 90 }), lot('h', { wallet_id: W.B, origin_lot_id: 'r', quantity_original: 10, quantity_remaining: 10, tx_id: 'venta', operation_type: 'SELL', destination_wallet_id: null })];
    const l = aggregateLogicalLot('r', lots, [cons('r', 'venta', 10, { operation_type: 'SELL' })])!;
    expect(l.route[1]).toMatchObject({ kind: 'reubicacion', from_wallet: 'A', to_wallet: 'B', quantity: 10 });
    expect(l.used).toBe(0);
    expect(l.remaining).toBe(100);
  });

  it('avisa si adquirido no es sin usar más usado', () => {
    const l = aggregateLogicalLot('r', [compra({ quantity_remaining: 50 })], [])!;
    expect(l.consistent).toBe(false);
  });

  it('comisión sumada al coste igual a lo traspasado del mismo lote: una es uso y la otra traspaso', () => {
    const lots = [compra({ quantity_original: 2 }), lot('h', { wallet_id: W.B, origin_lot_id: 'r', quantity_original: 1, quantity_remaining: 1, tx_id: 'traspaso', destination_wallet_id: W.B, tx_amount: 1 })];
    const l = aggregateLogicalLot('r', lots, [cons('r', 'traspaso', 1, { fee_asset: 'XYZ' }), cons('r', 'traspaso', 1, { fee_asset: 'XYZ' })])!;
    expect(l.used).toBe(1);
    expect(l.uses).toEqual([expect.objectContaining({ role: 'comision_red', quantity: 1 })]);
    expect(l.route[1]).toMatchObject({ kind: 'traspaso', quantity: 1 });
    expect(l.consistent).toBe(true);
  });

  it('ganancia y pérdida de una misma operación en varios lotes del árbol: una línea con el resultado sumado', () => {
    const lots = [compra({ quantity_remaining: 0 }), lot('h', { wallet_id: W.B, origin_lot_id: 'r', quantity_original: 50, tx_id: 't', destination_wallet_id: W.B, tx_amount: 50 })];
    const venta = { operation_type: 'SELL', cost_asset: 'EUR', destination_name: null };
    const l = aggregateLogicalLot('r', [{ ...lots[0], quantity_remaining: 0 }, lots[1]], [
      cons('r', 't', 50),
      cons('r', 'v', 50, { ...venta, fiscal_event_type: 'GAIN', gain_loss_eur: 5 }),
      cons('h', 'v', 50, { ...venta, fiscal_event_type: 'LOSS', gain_loss_eur: -8 }),
    ])!;
    expect(l.uses).toEqual([expect.objectContaining({ transaction_id: 'v', quantity: 100, gain_loss_eur: -3, fiscal_event_type: 'LOSS' })]);
  });

  it('devolución de margen: el principal sale sin efecto fiscal y cuenta como uso', () => {
    const lots = [compra({ operation_type: 'MARGIN_BORROW', quantity_remaining: 0 })];
    const l = aggregateLogicalLot('r', lots, [cons('r', 'repay', 100, { operation_type: 'MARGIN_REPAY', destination_name: null })])!;
    expect(l.uses).toEqual([expect.objectContaining({ role: 'devolucion_margen', fiscal_event_type: 'NONE', quantity: 100 })]);
    expect(l.consistent).toBe(true);
  });

  it('traspaso con la comisión pagada con un lote de la wallet de destino: lo traspasado y la reubicación no se mezclan', () => {
    // El motor reubica primero 0,4 a B (al pagar la comisión con un lote de B) y luego traslada 100 a B.
    const lots = [
      compra({ quantity_original: 100.4 }),
      lot('re', { wallet_id: W.B, origin_lot_id: 'r', quantity_original: 0.4, quantity_remaining: 0.4, tx_id: 'traspaso', destination_wallet_id: W.B, created_at: '2026-01-01T12:00:00.001Z' }),
      lot('tr', { wallet_id: W.B, origin_lot_id: 'r', quantity_original: 100, quantity_remaining: 100, tx_id: 'traspaso', destination_wallet_id: W.B, created_at: '2026-01-01T12:00:00.002Z' }),
    ];
    const l = aggregateLogicalLot('r', lots, [cons('r', 'traspaso', 0.4), cons('r', 'traspaso', 100)])!;
    expect(l.route.slice(1).map(s => [s.kind, s.quantity])).toEqual([['reubicacion', 0.4], ['traspaso', 100]]);
  });
});

describe('usos no computables (#708)', () => {
  it('una pérdida sin justificar de un lote de coste 0 sigue sin computar; una venta a 0, no', () => {
    const uso = (tipo: TreeConsumption['fiscal_event_type']) => aggregateLogicalLot('r', [compra()], [
      cons('r', 'uso', 100, { operation_type: tipo === 'NO_COMPUTABLE' ? 'LOST' : 'SELL', gain_loss_eur: 0, fiscal_event_type: tipo, destination_name: null }),
    ])!.uses[0].fiscal_event_type;
    expect(uso('NO_COMPUTABLE')).toBe('NO_COMPUTABLE');
    expect(uso('GAIN')).toBe('GAIN');
  });
});
