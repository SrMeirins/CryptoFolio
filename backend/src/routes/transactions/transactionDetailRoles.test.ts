import { describe, expect, it, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';

// Trazabilidad FIFO comprensible (#405). Datos sintéticos: dos compras en el
// exchange y un retiro de todo a la wallet fría que paga la red con el mismo
// activo: la comisión sale de la primera compra y el resto se traslada en dos
// lotes, uno por compra de origen.
let testDb: TestDatabase;
let app: import('express').Express;
const ids: Record<string, string> = {};
const detalle = async (key: string) => (await request(app).get(`/api/v1/transactions/${ids[key]}/detalle`)).body;

describe('detalle: papel de cada consumo y origen de cada lote (#405)', () => {
  beforeAll(async () => {
    testDb = await createTestDatabase();
    process.env.DATABASE_URL = testDb.connectionString;
    const { pool } = await import('../../db/client');
    const ex = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Exchange', 'exchange') RETURNING id`)).rows[0].id;
    const cold = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Fría', 'hardware') RETURNING id`)).rows[0].id;
    const tx = async (key: string, f: Record<string, unknown>) => {
      const cols = Object.keys(f);
      ids[key] = (await pool.query(`INSERT INTO transactions (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, Object.values(f))).rows[0].id;
    };
    const opened = '2026-01-10T10:00:00Z';
    await tx('buyA', { operation_type: 'BUY', timestamp: opened, asset: 'SINT', amount: 10, amount_net: 10, cost_asset: 'EUR', cost_amount: 10, wallet_id: ex });
    await tx('buyB', { operation_type: 'BUY', timestamp: opened, asset: 'SINT', amount: 5, amount_net: 5, cost_asset: 'EUR', cost_amount: 5, wallet_id: ex });
    await tx('retiro', { operation_type: 'WITHDRAW', timestamp: '2026-01-11T10:00:00Z', asset: 'SINT', amount: 14, amount_net: 14,
      fee_asset: 'SINT', fee_amount: 1, wallet_id: ex, destination_wallet_id: cold });

    // Un lote trasladado apunta a su lote de origen (origin_lot_id), como hace el motor.
    const lot = async (open: string, wallet: string, qty: number, remaining: number, origin: string | null = null) => (await pool.query(
      `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, fee_eur, open_transaction_id, opened_at, wallet_id, origin_lot_id)
       VALUES ('SINT', $1, $2, $1, 1, 0, $3, $4, $5, $6) RETURNING id`, [qty, remaining, open, opened, wallet, origin])).rows[0].id;
    const consume = (lotId: string, qty: number, proceeds: number, gain: number, event: string) => pool.query(
      `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
       VALUES ($1, $2, $3, $3, $4, $5, $6, NOW())`, [lotId, ids.retiro, qty, proceeds, gain, event]);
    const a = await lot(ids.buyA, ex, 10, 0);
    const b = await lot(ids.buyB, ex, 5, 0);
    await consume(a, 1, 1.004, 0.004, 'GAIN');   // comisión de red
    await consume(a, 9, 9, 0, 'NONE');           // traslado
    await consume(b, 5, 5, 0, 'NONE');           // traslado
    await lot(ids.retiro, cold, 9, 9, a);
    await lot(ids.retiro, cold, 5, 5, b);

    // Retiro cuya comisión de red sale, por el FIFO global, de un lote más
    // antiguo en otra wallet (#556): esa misma cantidad se reubica desde el
    // exchange a la otra wallet y no forma parte de lo traspasado.
    const otra = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Otra', 'exchange') RETURNING id`)).rows[0].id;
    await tx('buyC', { operation_type: 'BUY', timestamp: '2025-06-01T10:00:00Z', asset: 'SINT', amount: 3, amount_net: 3, cost_asset: 'EUR', cost_amount: 3, wallet_id: ex });
    await tx('retiroGlobal', { operation_type: 'WITHDRAW', timestamp: '2026-02-01T10:00:00Z', asset: 'SINT', amount: 2, amount_net: 2,
      fee_asset: 'SINT', fee_amount: 1, wallet_id: ex, destination_wallet_id: cold });
    const oldOpened = '2025-01-01T10:00:00Z';
    const lotAt = async (open: string, wallet: string, qty: number, at: string, origin: string | null = null) => (await pool.query(
      `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, fee_eur, open_transaction_id, opened_at, wallet_id, origin_lot_id)
       VALUES ('SINT', $1, 0, $1, 1, 0, $2, $3, $4, $5) RETURNING id`, [qty, open, at, wallet, origin])).rows[0].id;
    const enOtra = await lotAt(ids.buyC, otra, 1, oldOpened);
    const enEx = await lotAt(ids.buyC, ex, 3, oldOpened);
    const consumeG = (lotId: string, qty: number, gain: number, event: string) => pool.query(
      `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
       VALUES ($1, $2, $3::numeric, $3::numeric, $3::numeric + $4::numeric, $4::numeric, $5, NOW())`, [lotId, ids.retiroGlobal, qty, gain, event]);
    await consumeG(enOtra, 1, 0.5, 'GAIN');   // comisión de red, del lote de «Otra»
    await consumeG(enEx, 1, 0, 'NONE');       // reubicación a «Otra»
    await consumeG(enEx, 2, 0, 'NONE');       // traslado a «Fría»
    await lotAt(ids.retiroGlobal, otra, 1, oldOpened, enEx);
    await lotAt(ids.retiroGlobal, cold, 2, oldOpened, enEx);

    // Venta de SINT por EUR con la comisión en BNB (#556): el BNB se consume aparte.
    await tx('buyBnb', { operation_type: 'BUY', timestamp: '2025-01-05T10:00:00Z', asset: 'BNB', amount: 1, amount_net: 1, cost_asset: 'EUR', cost_amount: 500, wallet_id: ex });
    await tx('ventaBnb', { operation_type: 'SELL', timestamp: '2026-03-01T10:00:00Z', asset: 'SINT', amount: 1, amount_net: 1,
      cost_asset: 'EUR', cost_amount: 2, fee_asset: 'BNB', fee_amount: 0.01, wallet_id: ex });
    const bnbLot = (await pool.query(
      `INSERT INTO fifo_lots (asset, quantity_original, quantity_remaining, cost_basis_eur, price_per_unit_eur, fee_eur, open_transaction_id, opened_at, wallet_id)
       VALUES ('BNB', 1, 0.99, 500, 500, 0, $1, '2025-01-05T10:00:00Z', $2) RETURNING id`, [ids.buyBnb, ex])).rows[0].id;
    const sintLot = await lotAt(ids.buyC, ex, 1, '2025-06-01T10:00:00Z');
    for (const [lotId, qty, cost, proceeds] of [[bnbLot, 0.01, 5, 6], [sintLot, 1, 1, 1.94]] as const) {
      await pool.query(`INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
        VALUES ($1, $2, $3::numeric, $4::numeric, $5::numeric, $5::numeric - $4::numeric, 'GAIN', '2026-03-01T10:00:00Z')`, [lotId, ids.ventaBnb, qty, cost, proceeds]);
    }

    // Cadena de un lote con dos traslados (#556): compra en el exchange, traslado
    // a «Otra», traslado a «Fría» y venta allí. Cada lote apunta a su origen.
    await tx('compraCadena', { operation_type: 'BUY', timestamp: '2024-03-01T10:00:00Z', asset: 'SINT', amount: 4, amount_net: 4, cost_asset: 'EUR', cost_amount: 4, wallet_id: ex });
    await tx('traspaso1', { operation_type: 'WITHDRAW', timestamp: '2024-04-01T10:00:00Z', asset: 'SINT', amount: 4, amount_net: 4, wallet_id: ex, destination_wallet_id: otra });
    await tx('traspaso2', { operation_type: 'WITHDRAW', timestamp: '2024-05-01T10:00:00Z', asset: 'SINT', amount: 4, amount_net: 4, wallet_id: otra, destination_wallet_id: cold });
    await tx('ventaCadena', { operation_type: 'SELL', timestamp: '2024-06-01T10:00:00Z', asset: 'SINT', amount: 4, amount_net: 4, cost_asset: 'EUR', cost_amount: 8, wallet_id: cold });
    const cadenaAt = '2024-03-01T10:00:00Z';
    const l0 = await lotAt(ids.compraCadena, ex, 4, cadenaAt);
    const l1 = await lotAt(ids.traspaso1, otra, 4, cadenaAt, l0);
    const l2 = await lotAt(ids.traspaso2, cold, 4, cadenaAt, l1);
    for (const [lotId, txKey, gain, event] of [[l0, 'traspaso1', 0, 'NONE'], [l1, 'traspaso2', 0, 'NONE'], [l2, 'ventaCadena', 4, 'GAIN']] as const) {
      await pool.query(`INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
        VALUES ($1, $2, 4, 4, 4 + $3::numeric, $3::numeric, $4, NOW())`, [lotId, ids[txKey], gain, event]);
    }

    // Dos consumos iguales del mismo lote (#556): 1 se reubica a «Otra» (paga la
    // comisión allí por el FIFO global) y 1 se traslada a «Fría». Uno a uno.
    await tx('retiroIgual', { operation_type: 'WITHDRAW', timestamp: '2026-04-01T10:00:00Z', asset: 'SINT', amount: 1, amount_net: 1,
      fee_asset: 'SINT', fee_amount: 1, wallet_id: ex, destination_wallet_id: cold });
    const igualAt = '2025-02-01T10:00:00Z';
    const enOtraIgual = await lotAt(ids.buyC, otra, 1, '2025-01-15T10:00:00Z');
    const loteA = await lotAt(ids.buyC, ex, 2, igualAt);
    const consumeOn = (txKey: string, lotId: string, qty: number, event: string) => pool.query(
      `INSERT INTO fifo_lot_consumptions (lot_id, consuming_transaction_id, quantity_consumed, cost_basis_consumed_eur, proceeds_eur, gain_loss_eur, fiscal_event_type, consumed_at)
       VALUES ($1, $2, $3::numeric, $3::numeric, $3::numeric, 0, $4, NOW())`, [lotId, ids[txKey], qty, event]);
    await consumeOn('retiroIgual', enOtraIgual, 1, 'GAIN');
    await consumeOn('retiroIgual', loteA, 1, 'NONE');
    await consumeOn('retiroIgual', loteA, 1, 'NONE');
    await lotAt(ids.retiroIgual, otra, 1, igualAt, loteA);
    await lotAt(ids.retiroIgual, cold, 1, igualAt, loteA);

    // Comisión de red con «Sumar al coste» (#532): sale sin efecto fiscal y sin lote propio.
    await tx('retiroCoste', { operation_type: 'WITHDRAW', timestamp: '2026-05-01T10:00:00Z', asset: 'SINT', amount: 2, amount_net: 2,
      fee_asset: 'SINT', fee_amount: 1, wallet_id: ex, destination_wallet_id: cold });
    const loteB = await lotAt(ids.buyC, ex, 3, '2025-03-01T10:00:00Z');
    await consumeOn('retiroCoste', loteB, 1, 'NONE');
    await consumeOn('retiroCoste', loteB, 2, 'NONE');
    await lotAt(ids.retiroCoste, cold, 2, '2025-03-01T10:00:00Z', loteB);

    // Devolución de margen (#828): 10 comprados en el exchange, préstamo de 5 en la
    // wallet de margen y devolución de 6. El principal (5) sale del lote del préstamo;
    // el exceso (1) son intereses y el FIFO global toma la unidad del exchange,
    // que se reubica en la wallet de margen (NONE) antes de transmitirse (GAIN).
    const margen = (await pool.query(`INSERT INTO wallets (name, type) VALUES ('Margen', 'exchange') RETURNING id`)).rows[0].id;
    await tx('buyM', { operation_type: 'BUY', timestamp: '2025-07-01T10:00:00Z', asset: 'SINT', amount: 10, amount_net: 10, cost_asset: 'EUR', cost_amount: 10, wallet_id: ex });
    await tx('prestamo', { operation_type: 'MARGIN_BORROW', timestamp: '2025-07-02T10:00:00Z', asset: 'SINT', amount: 5, amount_net: 5, wallet_id: margen });
    await tx('devolucion', { operation_type: 'MARGIN_REPAY', timestamp: '2025-07-03T10:00:00Z', asset: 'SINT', amount: 6, amount_net: 6, wallet_id: margen });
    const compraM = await lotAt(ids.buyM, ex, 10, '2025-07-01T10:00:00Z');
    const prestado = await lotAt(ids.prestamo, margen, 5, '2025-07-02T10:00:00Z');
    await consumeOn('devolucion', prestado, 5, 'NONE');
    await consumeOn('devolucion', compraM, 1, 'NONE');
    await consumeOn('devolucion', compraM, 1, 'GAIN');
    await lotAt(ids.devolucion, margen, 1, '2025-07-01T10:00:00Z', compraM);

    const { default: router } = await import('./transactionDetail');
    app = express();
    app.use('/api/v1/transactions', router);
  });
  afterAll(async () => { if (testDb) await testDb.teardown(); });

  it('una devolución de margen separa el principal de la reubicación del FIFO global y de los intereses (#828)', async () => {
    const d = await detalle('devolucion');
    const roles = d.fifo.consumed.map((c: { role: string; quantity: number; destination_name: string | null }) => [c.role, c.quantity, c.destination_name]);
    expect(roles).toEqual(expect.arrayContaining([['devolucion_margen', 5, null], ['reubicacion', 1, 'Margen'], ['intereses_margen', 1, null]]));
    // El principal que se muestra es el de la deuda (5), no el total devuelto (6).
    const principal = d.fifo.consumed.filter((c: { role: string }) => c.role === 'devolucion_margen').reduce((s: number, c: { quantity: number }) => s + c.quantity, 0);
    expect(principal).toBe(5);
  });

  it('el retiro separa la comisión de red del traslado, con su destino', async () => {
    const d = await detalle('retiro');
    const roles = d.fifo.consumed.map((c: { role: string; quantity: number; destination_name: string }) => [c.role, c.quantity, c.destination_name]);
    expect(roles).toEqual(expect.arrayContaining([['comision_red', 1, 'Fría'], ['traslado', 9, 'Fría'], ['traslado', 5, 'Fría']]));
    expect(d.fifo.totals.gain_loss_eur).toBeCloseTo(0.004, 10);
  });

  it('cada lote trasladado enlaza a la compra de la que viene', async () => {
    const d = await detalle('retiro');
    const sources = d.fifo.opened.map((l: { quantity_original: number; source: { id: string } | null }) => [l.quantity_original, l.source?.id]);
    expect(sources).toEqual([[9, ids.buyA], [5, ids.buyB]]);
  });

  it('una compra dice quién consumió su lote, con papel y destino; un lote nacido en ella no tiene origen', async () => {
    const d = await detalle('buyA');
    expect(d.fifo.opened[0].source).toBeNull();
    // Lote lógico (#556): la comisión de red es un uso; el traslado va al recorrido.
    const lot = d.lots[0];
    expect(lot.uses.map((c: { role: string; quantity: number }) => [c.role, c.quantity])).toEqual([['comision_red', 1]]);
    expect(lot.route.map((r: { kind: string; to_wallet: string; quantity: number }) => [r.kind, r.to_wallet, r.quantity])).toEqual([['origen', 'Exchange', 10], ['traspaso', 'Fría', 9]]);
    expect(lot).toMatchObject({ used: 1, remaining: 9, consistent: true });
  });

  it('la comisión de red pagada con un lote de otra wallet reubica esa cantidad: no es un segundo traslado (#556)', async () => {
    const d = await detalle('retiroGlobal');
    const roles = d.fifo.consumed.map((c: { role: string; quantity: number; destination_name: string }) => [c.role, c.quantity, c.destination_name]);
    expect(roles).toEqual(expect.arrayContaining([['comision_red', 1, 'Fría'], ['reubicacion', 1, 'Otra'], ['traslado', 2, 'Fría']]));
    expect(roles.filter((r: unknown[]) => r[0] === 'traslado')).toHaveLength(1);
    // En la vida del lote del exchange, la misma reubicación con su destino.
    const ex = d.fifo.consumed.find((c: { role: string }) => c.role === 'reubicacion');
    // En el lote lógico del exchange, la reubicación y el traspaso van al recorrido; no son usos.
    const lot = d.lots.find((l: { lot_ids: string[] }) => l.lot_ids.includes(ex.lot_id));
    expect(lot.route.map((r: { kind: string; to_wallet: string }) => [r.kind, r.to_wallet])).toEqual([['origen', 'Exchange'], ['reubicacion', 'Otra'], ['traspaso', 'Fría']]);
    expect(lot.uses).toEqual([]);
    // Y en la cadena del lote reubicado, el paso es una reubicación, no un traspaso.
    const reubicado = d.fifo.opened.find((l: { wallet_name: string }) => l.wallet_name === 'Otra');
    expect(reubicado.chain.map((c: { kind: string }) => c.kind)).toEqual(['origen', 'reubicacion']);
  });

  it('el BNB que paga la comisión de una venta es un pago de comisión; lo vendido sigue siendo venta (#556)', async () => {
    // El desglose fiscal valora la comisión: sin salir a internet.
    vi.stubEnv('PRICE_SOURCES_OFFLINE', 'true');
    const d = await detalle('ventaBnb');
    const roles = d.fifo.consumed.map((c: { asset: string; role: string }) => [c.asset, c.role]);
    expect(roles).toEqual(expect.arrayContaining([['BNB', 'comision'], ['SINT', 'venta']]));
    // Qué pasa con su valor (#669): en una venta se resta de lo obtenido; solo en el pago de comisión.
    const efectos = d.fifo.consumed.map((c: { asset: string; fee_payment: string | null }) => [c.asset, c.fee_payment]);
    expect(efectos).toEqual(expect.arrayContaining([['BNB', 'obtenido'], ['SINT', null]]));
    // Y en la vida del lote, desde la compra de BNB y desde la propia venta, el mismo papel.
    const compra = await detalle('buyBnb');
    expect(compra.lots[0].uses.map((u: { role: string }) => u.role)).toEqual(['comision']);
    const bnb = d.lots.find((l: { asset: string }) => l.asset === 'BNB');
    expect(bnb.uses.map((u: { role: string; fee_payment: string | null }) => [u.role, u.fee_payment])).toEqual([['comision', 'obtenido']]);
  });

  it('la vida del lote sigue la cadena real de origin_lot_id: compra, traspaso 1 y traspaso 2 (#556)', async () => {
    const d = await detalle('ventaCadena');
    const chain = d.fifo.consumed[0].lot.chain.map((s: { transaction_id: string; wallet_name: string }) => [s.transaction_id, s.wallet_name]);
    expect(chain).toEqual([[ids.compraCadena, 'Exchange'], [ids.traspaso1, 'Otra'], [ids.traspaso2, 'Fría']]);
    expect(d.fifo.consumed[0].lot.chain.map((c: { kind: string }) => c.kind)).toEqual(['origen', 'traspaso', 'traspaso']);
    // Lote lógico (#556): un solo lote con la compra como raíz, los traspasos en el recorrido y la venta como único uso.
    expect(d.lots).toHaveLength(1);
    expect(d.lots[0]).toMatchObject({ quantity: 4, used: 4, remaining: 0, consistent: true, origin: { transaction_id: ids.compraCadena } });
    expect(d.lots[0].route.map((r: { kind: string; to_wallet: string }) => [r.kind, r.to_wallet])).toEqual([['origen', 'Exchange'], ['traspaso', 'Otra'], ['traspaso', 'Fría']]);
    expect(d.lots[0].uses.map((u: { transaction_id: string; role: string }) => [u.transaction_id, u.role])).toEqual([[ids.ventaCadena, 'venta']]);
    // El lote que abre un traslado enlaza con quien abrió su lote de origen, no por cantidad y fecha.
    const t2 = await detalle('traspaso2');
    expect(t2.fifo.opened[0].source.id).toBe(ids.traspaso1);
    expect(t2.fifo.opened[0].chain.map((s: { transaction_id: string }) => s.transaction_id)).toEqual([ids.compraCadena, ids.traspaso1, ids.traspaso2]);
    expect(t2.lots[0].uses[0]).toMatchObject({ transaction_id: ids.ventaCadena, role: 'venta', tx_wallet_name: 'Fría', gain_loss_eur: 4 });
  });

  it('dos consumos iguales del mismo lote: una reubicación y un traslado, uno a uno (#556)', async () => {
    const d = await detalle('retiroIgual');
    const roles = d.fifo.consumed.map((c: { role: string; destination_name: string }) => [c.role, c.destination_name]).sort();
    expect(roles).toEqual([['comision_red', 'Fría'], ['reubicacion', 'Otra'], ['traslado', 'Fría']]);
  });

  it('con «Sumar al coste», la comisión de red sin lote propio no es un traslado (#532, #556)', async () => {
    const d = await detalle('retiroCoste');
    const roles = d.fifo.consumed.map((c: { role: string; quantity: number; fiscal_event_type: string }) => [c.role, c.quantity, c.fiscal_event_type]);
    expect(roles).toEqual(expect.arrayContaining([['comision_red', 1, 'NONE'], ['traslado', 2, 'NONE']]));
    // En el lote lógico, la comisión sumada al coste es un uso sin efecto fiscal; lo traspasado, recorrido.
    expect(d.lots[0].uses).toEqual([expect.objectContaining({ role: 'comision_red', quantity: 1, fiscal_event_type: 'NONE' })]);
    expect(d.lots[0].route.map((r: { kind: string; quantity: number }) => [r.kind, r.quantity])).toEqual([['origen', 3], ['traspaso', 2]]);
  });
});
