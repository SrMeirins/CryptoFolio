import { describe, expect, it } from 'vitest';
import { movimientosNuevos, separarLlegadas } from './llegadasEmparejadas';
import type { MovimientoTraspaso } from '../fifo/depositosEmparejados';
import type { PreviewLote } from './lote';

// Vista previa (#693): los depósitos que son la llegada de un traspaso no piden coste. Datos sintéticos.
const WALLETS = { 'Binance Spot': 'w-spot', Bitvavo: 'w-bitvavo' };
const nombre = (id: string) => Object.entries(WALLETS).find(([, v]) => v === id)?.[0] ?? null;
const T = '2024-02-01T10:00:00Z';

const salida = (over: Partial<MovimientoTraspaso> = {}): MovimientoTraspaso => ({
  id: 's1', operation_type: 'WITHDRAW', timestamp: new Date(T), asset: 'AAA', amount: 1, amount_net: 1, fee_amount: null,
  wallet_id: 'w-bitvavo', destination_wallet_id: 'w-spot', destination_pending: false, tx_hash: null, ...over,
});
const deposito = (hash: string, over: Record<string, unknown> = {}) => ({
  operationType: 'DEPOSIT_CRYPTO' as const, timestamp: new Date('2024-02-01T10:20:00Z'), asset: 'AAA', amount: 1, amountNet: 1,
  account: 'Spot', subTradeCount: 1, rawRowHashes: [hash], isNew: true, needsCostReview: true, archivo: 0, ...over,
});
const revision = (txKey: string, over = {}) => ({ txKey, timestamp: '2024-02-01T10:20:00.000Z', asset: 'AAA', amount: 1, historicalPrice: 100, ...over });
const lote = (transactions: unknown[], depositReviews: unknown[]) => ({ transactions, depositReviews }) as unknown as Pick<PreviewLote, 'transactions' | 'depositReviews'>;

describe('separarLlegadas', () => {
  it('no pide coste a un depósito nuevo que es la llegada de una salida ya guardada', () => {
    const r = separarLlegadas(lote([deposito('h1')], [revision('h1')]), [salida()], WALLETS, nombre);
    expect(r.depositReviews).toEqual([]);
    expect(r.llegadas).toEqual([{ txKey: 'h1', timestamp: '2024-02-01T10:20:00.000Z', asset: 'AAA', amount: 1, origen: 'Bitvavo' }]);
  });

  it('sí lo pide a un depósito sin salida que lo explique', () => {
    const r = separarLlegadas(lote([deposito('h1'), deposito('h2', { asset: 'BBB' })], [revision('h1'), revision('h2', { asset: 'BBB' })]), [salida()], WALLETS, nombre);
    expect(r.depositReviews.map(d => d.txKey)).toEqual(['h2']);
    expect(r.llegadas.map(l => l.txKey)).toEqual(['h1']);
  });

  it('con la salida en otra wallet destino, el depósito sigue pidiendo coste', () => {
    const r = separarLlegadas(lote([deposito('h1')], [revision('h1')]), [salida({ destination_wallet_id: 'w-otra' })], WALLETS, nombre);
    expect(r.depositReviews.map(d => d.txKey)).toEqual(['h1']);
    expect(r.llegadas).toEqual([]);
  });

  it('un depósito ya guardado sin coste y emparejado deja de pedirse', () => {
    const guardado: MovimientoTraspaso = salida({ id: 'd1', operation_type: 'DEPOSIT_CRYPTO', wallet_id: 'w-spot', destination_wallet_id: null, timestamp: new Date('2024-02-01T10:20:00Z') });
    const r = separarLlegadas(lote([], [revision('d1', { existingInDb: true })]), [salida(), guardado], WALLETS, nombre);
    expect(r.depositReviews).toEqual([]);
    expect(r.llegadas[0].origen).toBe('Bitvavo');
  });

  it('un depósito que llega mucho después de la salida no se empareja (ventana de 24 h)', () => {
    const lejos = deposito('h1', { timestamp: new Date('2024-02-10T10:00:00Z') });
    const r = separarLlegadas(lote([lejos], [revision('h1')]), [salida()], WALLETS, nombre);
    expect(r.depositReviews.map(d => d.txKey)).toEqual(['h1']);
  });
});

describe('movimientosNuevos con destinos elegidos (#693)', () => {
  const retiro = { operationType: 'WITHDRAW' as const, timestamp: new Date(T), asset: 'AAA', amount: 1, amountNet: 1, account: 'Bitvavo', rawRowHashes: ['r1'], isNew: true }

  it('un retiro nuevo sin destino resuelto no entra (límite de la vista previa)', () => {
    expect(movimientosNuevos([retiro], WALLETS)).toEqual([])
  })

  it('con destino elegido entra y se puede emparejar con un depósito nuevo', () => {
    const destino = '11111111-1111-1111-1111-111111111111'
    const r = movimientosNuevos([retiro], { ...WALLETS, 'Binance Spot': destino }, { r1: destino })
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ operation_type: 'WITHDRAW', destination_wallet_id: destino })
    expect(movimientosNuevos([retiro], WALLETS, { r1: '__external__' })).toEqual([])
  })

  it('el retiro lleva el hash del historial de retiradas, como lo guarda el importador, y también el destino por activo', () => {
    const destino = '11111111-1111-1111-1111-111111111111'
    const r = movimientosNuevos([{ ...retiro, destino: { txHash: 'abc' } }], WALLETS, { AAA: destino })
    expect(r).toHaveLength(1)
    expect(r[0].tx_hash).toBe('abc')
  })
})
