import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, TestDatabase } from '../../test/setup-test-db';
import type { Transaction } from './constants';

// Ajustes de la precarga (#737): la operación nueva o editada, o el destino
// nuevo de un retiro, aplicados a las operaciones que el motor ejecuta en seco
// antes de la transacción, para pedir sus precios antes del primer intento.

let testDb: TestDatabase;
let mod: { insert: typeof import('../../routes/transactions/transactionsInsert'); destino: typeof import('../csv/retiradas/asignarDestino') };

beforeAll(async () => {
  testDb = await createTestDatabase();
  process.env.DATABASE_URL = testDb.connectionString;
  mod = { insert: await import('../../routes/transactions/transactionsInsert'), destino: await import('../csv/retiradas/asignarDestino') };
}, 30000);

afterAll(async () => {
  const { pool } = await import('../../db/client');
  await pool.end();
  await testDb.teardown();
});

const tx = (id: string, extra: Partial<Transaction> = {}): Transaction => ({
  id, operation_type: 'WITHDRAW', timestamp: new Date('2024-01-01T10:00:00Z'), asset: 'BTC', amount: 1, amount_net: 1,
  cost_asset: null, cost_amount: null, price_per_unit: null, fee_asset: 'BTC', fee_amount: 0.001,
  wallet_id: 'w1', destination_wallet_id: null, destination_pending: true, ...extra,
});

const fila = {
  operationType: 'BUY_CRYPTO', timestamp: new Date('2024-02-01T09:30:00Z'), asset: 'ETH', amount: 2, amountNet: 2,
  costAsset: 'BTC', costAmount: 0.1, pricePerUnit: null, feeAsset: 'BNB', feeAmount: 0.01, walletId: 'w1',
  destinationWalletId: null, notes: null,
};

describe('ajustes de la precarga del motor (#737)', () => {
  it('una operación nueva se añade con sus activos e instante', () => {
    const txs = [tx('a')];
    mod.insert.ajustePrecargaDeFila(fila, null)(txs);
    expect(txs).toHaveLength(2);
    expect(txs[1]).toMatchObject({ operation_type: 'BUY_CRYPTO', asset: 'ETH', cost_asset: 'BTC', fee_asset: 'BNB', timestamp: fila.timestamp });
  });

  it('la operación editada sustituye a la original en su sitio', () => {
    const txs = [tx('a'), tx('b', { included_fee_asset: 'BTC', included_fee_amount: 0.0001 }), tx('c')];
    mod.insert.ajustePrecargaDeFila(fila, 'b')(txs);
    expect(txs.map(t => t.id)).toEqual(['a', 'b', 'c']);
    expect(txs[1]).toMatchObject({ asset: 'ETH', timestamp: fila.timestamp, included_fee_asset: 'BTC' });
  });

  it('el destino nuevo de un retiro: wallet propia, externa, regalo o pérdida', () => {
    const txs = [tx('r')];
    mod.destino.ajusteDestino('r', 'w2', 'ext')(txs);
    expect(txs[0]).toMatchObject({ destination_wallet_id: 'w2', destination_pending: false, operation_type: 'WITHDRAW' });
    mod.destino.ajusteDestino('r', '__external__', 'ext')(txs);
    expect(txs[0].destination_wallet_id).toBe('ext');
    mod.destino.ajusteDestino('r', '__gift__', 'ext')(txs);
    expect(txs[0]).toMatchObject({ operation_type: 'GIFT_SENT', destination_wallet_id: null });
    mod.destino.ajusteDestino('r', '__lost__', 'ext')(txs);
    expect(txs[0].operation_type).toBe('LOST');
    // Otra operación: no toca nada.
    expect(() => mod.destino.ajusteDestino('x', 'w2', null)(txs)).not.toThrow();
  });
});
