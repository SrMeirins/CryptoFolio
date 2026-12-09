import { describe, expect, it } from 'vitest';
import { emparejarDepositos, emparejadosJson, type MovimientoTraspaso } from './depositosEmparejados';

// Emparejado salida con destino y DEPOSIT_CRYPTO de su llegada (#681). Datos sintéticos.
const base = { asset: 'AAA', amount: 1, amount_net: 1, fee_amount: null, destination_wallet_id: null, destination_pending: false, tx_hash: null };
const salida = (id: string, ts: string, o: Partial<MovimientoTraspaso> = {}): MovimientoTraspaso =>
  ({ ...base, id, operation_type: 'WITHDRAW', timestamp: new Date(ts), wallet_id: 'A', destination_wallet_id: 'B', ...o });
const deposito = (id: string, ts: string, o: Partial<MovimientoTraspaso> = {}): MovimientoTraspaso =>
  ({ ...base, id, operation_type: 'DEPOSIT_CRYPTO', timestamp: new Date(ts), wallet_id: 'B', ...o });
const pares = (m: Map<string, { salidaId: string }>) => Object.fromEntries([...m].map(([d, e]) => [d, e.salidaId]));

describe('emparejarDepositos (#681)', () => {
  it('empareja el depósito de la wallet destino con la misma cantidad y dentro de la ventana', () => {
    const r = emparejarDepositos([salida('s', '2024-01-01T10:00:00Z'), deposito('d', '2024-01-01T10:20:00Z')]);
    expect(r.get('d')).toEqual({ depositoId: 'd', salidaId: 's', comisionImplicita: 0 });
  });

  it('también la transferencia interna con destino', () => {
    const r = emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { operation_type: 'TRANSFER_INTERNAL' }), deposito('d', '2024-01-01T10:00:00Z')]);
    expect(r.has('d')).toBe(true);
  });

  it('admite la llegada hasta 1 h antes (relojes distintos) y 24 h después, no fuera', () => {
    const con = (ts: string) => emparejarDepositos([salida('s', '2024-01-01T10:00:00Z'), deposito('d', ts)]).size;
    expect(con('2024-01-01T09:01:00Z')).toBe(1);
    expect(con('2024-01-01T08:59:00Z')).toBe(0);
    expect(con('2024-01-02T09:59:00Z')).toBe(1);
    expect(con('2024-01-02T10:01:00Z')).toBe(0);
  });

  it('no empareja con otro activo, otra wallet, destino pendiente, sin destino ni depósito mayor', () => {
    const d = deposito('d', '2024-01-01T10:10:00Z');
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { asset: 'BBB' }), d]).size).toBe(0);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { destination_wallet_id: 'C' }), d]).size).toBe(0);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { destination_pending: true }), d]).size).toBe(0);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { destination_wallet_id: null }), d]).size).toBe(0);
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { amount: 0.99 }), d]).size).toBe(0);
  });

  it('tolera el redondeo relativo de 1e-6 en la cantidad', () => {
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { amount: 1.0000005 }), deposito('d', '2024-01-01T10:00:00Z')])
      .get('d')?.comisionImplicita).toBe(0);
  });

  describe('salida sin comisión registrada y depósito algo menor (Binance sin historial de retiradas)', () => {
    it('hasta el 1 % de diferencia, la diferencia es comisión implícita de la salida', () => {
      const r = emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { amount: 1 }), deposito('d', '2024-01-01T10:30:00Z', { amount_net: 0.995 })]);
      expect(r.get('d')?.salidaId).toBe('s');
      expect(r.get('d')?.comisionImplicita).toBeCloseTo(0.005, 12);
    });

    it('más del 1 %, o con comisión registrada, no empareja', () => {
      expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z'), deposito('d', '2024-01-01T10:30:00Z', { amount_net: 0.989 })]).size).toBe(0);
      expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { fee_amount: 0.001 }), deposito('d', '2024-01-01T10:30:00Z', { amount_net: 0.995 })]).size).toBe(0);
    });

    it('solo si es el único candidato por ambos lados', () => {
      expect(emparejarDepositos([
        salida('s', '2024-01-01T10:00:00Z'),
        deposito('d1', '2024-01-01T10:30:00Z', { amount_net: 0.995 }),
        deposito('d2', '2024-01-01T11:30:00Z', { amount_net: 0.996 }),
      ]).size).toBe(0);
      expect(emparejarDepositos([
        salida('s1', '2024-01-01T10:00:00Z'),
        salida('s2', '2024-01-01T10:10:00Z'),
        deposito('d', '2024-01-01T10:30:00Z', { amount_net: 0.995 }),
      ]).size).toBe(0);
    });

    it('la cantidad exacta tiene prioridad sobre la aproximada', () => {
      const r = emparejarDepositos([
        salida('s', '2024-01-01T10:00:00Z'),
        deposito('aprox', '2024-01-01T10:01:00Z', { amount_net: 0.995 }),
        deposito('exacto', '2024-01-01T12:00:00Z'),
      ]);
      expect(pares(r)).toEqual({ exacto: 's' });
    });
  });

  describe('hash de transacción', () => {
    it('con el mismo hash empareja aunque la hora no encaje, si el depósito no es mayor', () => {
      const r = emparejarDepositos([
        salida('s', '2024-01-01T10:00:00Z', { tx_hash: '0xABC' }),
        deposito('d', '2024-01-10T10:00:00Z', { tx_hash: 'abc' }),
      ]);
      expect(r.get('d')?.salidaId).toBe('s');
      expect(emparejarDepositos([
        salida('s', '2024-01-01T10:00:00Z', { tx_hash: 'abc' }),
        deposito('d', '2024-01-01T10:00:00Z', { tx_hash: 'abc', amount_net: 1.5 }),
      ]).size).toBe(0);
    });

    it('mismo hash, salida sin comisión y depósito algo menor: la diferencia es comisión implícita', () => {
      const r = emparejarDepositos([
        salida('s', '2024-01-01T10:00:00Z', { tx_hash: 'abc' }),
        deposito('d', '2024-01-01T10:00:00Z', { tx_hash: 'abc', amount_net: 0.998 }),
      ]);
      expect(r.get('d')?.comisionImplicita).toBeCloseTo(0.002, 12);
    });

    it('mismo hash: toda la diferencia es comisión implícita, aunque pase del 1 %', () => {
      const r = emparejarDepositos([
        salida('s', '2024-01-01T10:00:00Z', { tx_hash: 'abc' }),
        deposito('d', '2024-01-01T10:00:00Z', { tx_hash: 'abc', amount_net: 0.9 }),
      ]);
      expect(r.get('d')?.comisionImplicita).toBeCloseTo(0.1, 12);
    });

    it('mismo hash y comisión registrada menor que la diferencia: lo que no llega también es comisión implícita', () => {
      // `amount` es lo que debería llegar; la comisión registrada va aparte.
      const r = emparejarDepositos([
        salida('s', '2024-01-01T10:00:00Z', { tx_hash: 'abc', fee_amount: 0.001 }),
        deposito('d', '2024-01-01T10:00:00Z', { tx_hash: 'abc', amount_net: 0.98 }),
      ]);
      expect(r.get('d')?.comisionImplicita).toBeCloseTo(0.02, 12);
    });

    it('hashes distintos nunca emparejan', () => {
      expect(emparejarDepositos([
        salida('s', '2024-01-01T10:00:00Z', { tx_hash: 'abc' }),
        deposito('d', '2024-01-01T10:00:00Z', { tx_hash: 'def' }),
      ]).size).toBe(0);
    });
  });

  describe('asignación uno a uno', () => {
    it('dos depósitos iguales y una salida emparejan solo el más próximo', () => {
      const r = emparejarDepositos([
        salida('s', '2024-01-01T10:00:00Z'),
        deposito('lejos', '2024-01-02T09:00:00Z'),
        deposito('cerca', '2024-01-01T10:05:00Z'),
      ]);
      expect(pares(r)).toEqual({ cerca: 's' });
    });

    it('primero el depósito con un único candidato: no lo deja libre un par más próximo', () => {
      // D1 alcanza S1 y S2 (más cerca de S2); D2 solo alcanza S2.
      const r = emparejarDepositos([
        salida('s1', '2024-01-01T10:00:00Z'),
        salida('s2', '2024-01-01T10:30:00Z'),
        deposito('d1', '2024-01-01T10:25:00Z'),
        deposito('d2', '2024-01-02T10:15:00Z'),
      ]);
      expect(pares(r)).toEqual({ d1: 's1', d2: 's2' });
    });

    it('empates a la misma distancia: decide el id, sea cual sea el orden de entrada', () => {
      const movs = [
        salida('s', '2024-01-01T10:00:00Z'),
        deposito('db', '2024-01-01T10:10:00Z'),
        deposito('da', '2024-01-01T09:50:00Z'),
      ];
      expect(pares(emparejarDepositos(movs))).toEqual({ da: 's' });
      expect(pares(emparejarDepositos([...movs].reverse()))).toEqual({ da: 's' });
    });

    it('sin hash, dos traspasos iguales pueden cruzarse; los dos depósitos quedan emparejados', () => {
      // Límite documentado: con importes iguales solo la proximidad decide el origen de cada llegada.
      const r = emparejarDepositos([
        salida('s1', '2024-01-01T10:00:00Z'),
        salida('s2', '2024-01-01T10:30:00Z'),
        deposito('d1', '2024-01-01T10:28:00Z'),
        deposito('d2', '2024-01-01T10:35:00Z'),
      ]);
      expect(pares(r)).toEqual({ d1: 's2', d2: 's1' });
    });
  });

  it('nunca empareja fiat', () => {
    expect(emparejarDepositos([salida('s', '2024-01-01T10:00:00Z', { asset: 'EUR' }), deposito('d', '2024-01-01T10:00:00Z', { asset: 'EUR' })]).size).toBe(0);
  });

  it('emparejadosJson: el depósito apunta a su salida y la salida a su llegada, con la comisión implícita', () => {
    const r = emparejarDepositos([salida('s', '2024-01-01T10:00:00Z'), deposito('d', '2024-01-01T10:00:00Z', { amount_net: 0.995 })]);
    expect(JSON.parse(emparejadosJson(r))).toEqual({ d: { salida: 's' }, s: { llegada: 'd', comision: expect.closeTo(0.005, 12) } });
  });
});
