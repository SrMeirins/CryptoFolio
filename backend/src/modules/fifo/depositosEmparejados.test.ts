import { describe, expect, it } from 'vitest';
import { emparejarDepositos, type MovimientoTraspaso } from './depositosEmparejados';

// Emparejado salida con destino y DEPOSIT_CRYPTO de su llegada (#681). Datos sintéticos.
const base = { asset: 'AAA', amount: 1, amount_net: 1, destination_wallet_id: null, destination_pending: false, tx_hash: null };
const salida = (id: string, ts: string, o: Partial<MovimientoTraspaso> = {}): MovimientoTraspaso =>
  ({ ...base, id, operation_type: 'WITHDRAW', timestamp: new Date(ts), wallet_id: 'A', destination_wallet_id: 'B', ...o });
const deposito = (id: string, ts: string, o: Partial<MovimientoTraspaso> = {}): MovimientoTraspaso =>
  ({ ...base, id, operation_type: 'DEPOSIT_CRYPTO', timestamp: new Date(ts), wallet_id: 'B', ...o });

describe('emparejarDepositos (#681)', () => {
  it('empareja el depósito de la wallet destino con la misma cantidad y dentro de la ventana', () => {
    expect([...emparejarDepositos([salida('s', '2024-01-01T10:00:00Z'), deposito('d', '2024-01-01T10:20:00Z')])]).toEqual(['d']);
  });

  it('también la transferencia interna con destino', () => {
    const r = emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { operation_type: 'TRANSFER_INTERNAL' }), deposito('d', '2024-01-01T10:00:00Z')]);
    expect(r.has('d')).toBe(true);
  });

  it('admite la llegada hasta 1 h antes (relojes distintos) y 72 h después, no fuera', () => {
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z'), deposito('d', '2024-01-01T09:01:00Z')]).size).toBe(1);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z'), deposito('d', '2024-01-01T08:59:00Z')]).size).toBe(0);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z'), deposito('d', '2024-01-04T09:59:00Z')]).size).toBe(1);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z'), deposito('d', '2024-01-04T10:01:00Z')]).size).toBe(0);
  });

  it('no empareja con otra cantidad, otro activo, otra wallet, destino pendiente o sin destino', () => {
    const d = deposito('d', '2024-01-01T10:10:00Z');
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { amount: 0.99 }), d]).size).toBe(0);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { asset: 'BBB' }), d]).size).toBe(0);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { destination_wallet_id: 'C' }), d]).size).toBe(0);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { destination_pending: true }), d]).size).toBe(0);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { destination_wallet_id: null }), d]).size).toBe(0);
  });

  it('tolera el redondeo relativo de 1e-6 en la cantidad', () => {
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { amount: 1.0000005 }), deposito('d', '2024-01-01T10:00:00Z')]).size).toBe(1);
  });

  it('con hash en ambos lados manda el hash, aunque la hora o la cantidad no encajen', () => {
    const r = emparejarDepositos([
      salida('s', '2024-01-01T10:00:00Z', { tx_hash: '0xABC' }),
      deposito('d', '2024-01-10T10:00:00Z', { tx_hash: 'abc', amount_net: 0.5 }),
    ]);
    expect(r.has('d')).toBe(true);
    expect(emparejarDepositos([
      salida('s', '2024-01-01T10:00:00Z', { tx_hash: 'abc' }),
      deposito('d', '2024-01-01T10:00:00Z', { tx_hash: 'def' }),
    ]).size).toBe(0);
  });

  it('uno a uno: dos depósitos iguales y una salida emparejan solo el más próximo', () => {
    const r = emparejarDepositos([
      salida('s', '2024-01-01T10:00:00Z'),
      deposito('lejos', '2024-01-02T10:00:00Z'),
      deposito('cerca', '2024-01-01T10:05:00Z'),
    ]);
    expect([...r]).toEqual(['cerca']);
  });

  it('nunca empareja fiat', () => {
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { asset: 'EUR' }), deposito('d', '2024-01-01T10:00:00Z', { asset: 'EUR' })]).size).toBe(0);
  });
});
