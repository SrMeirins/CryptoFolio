import { describe, expect, it } from 'vitest';
import { rotuloTipoFiscal } from './tipoFiscal';
import { DB_OPERATION_TYPES } from '../history/operationGroups';

// Rótulo del tipo en las exportaciones (#669), igual que en la pantalla.
describe('rotuloTipoFiscal (#669)', () => {
  it('compras y ventas según lo recibido: fiat es venta; cripto, permuta', () => {
    expect(rotuloTipoFiscal({ tipo: 'SELL', activoRecibido: 'EUR', pagoComision: null })).toBe('Venta');
    expect(rotuloTipoFiscal({ tipo: 'BUY', activoRecibido: 'XRP', pagoComision: null })).toBe('Permuta');
    expect(rotuloTipoFiscal({ tipo: 'SELL_CRYPTO', activoRecibido: 'USDT', pagoComision: null })).toBe('Permuta');
  });

  it('el BNB de la comisión de una compra o una venta es un pago de comisión', () => {
    expect(rotuloTipoFiscal({ tipo: 'SELL', activoRecibido: null, pagoComision: 'obtenido' })).toBe('Pago de comisión');
    expect(rotuloTipoFiscal({ tipo: 'BUY', activoRecibido: null, pagoComision: 'coste' })).toBe('Pago de comisión');
  });

  it('la comisión en otro activo de una devolución de margen es un pago de comisión, como en el detalle (#879)', () => {
    expect(rotuloTipoFiscal({ tipo: 'MARGIN_REPAY', activoRecibido: null, pagoComision: 'aparte' })).toBe('Pago de comisión');
    // Los intereses (y la comisión en el mismo activo) siguen como «Margen».
    expect(rotuloTipoFiscal({ tipo: 'MARGIN_REPAY', activoRecibido: null, pagoComision: null })).toBe('Margen');
  });

  it('resto de tipos en castellano; un tipo desconocido, tal cual', () => {
    expect(rotuloTipoFiscal({ tipo: 'FEE_EXCHANGE', activoRecibido: null, pagoComision: null })).toBe('Comisión');
    expect(rotuloTipoFiscal({ tipo: 'LOST', activoRecibido: null, pagoComision: null })).toBe('Pérdida');
    expect(rotuloTipoFiscal({ tipo: 'OTRO', activoRecibido: null, pagoComision: null })).toBe('OTRO');
  });
});

// Tipos que nunca llegan a una fila fiscal: no consumen lotes (#717). Lista a
// mano, según los `case` de processTransaction (fifo/engine.ts): los que no
// llaman a processSell, processLost, processTransfer, processFee ni
// processMarginRepay, ni abren lote con coste de compra. Un tipo nuevo que no
// esté aquí necesita rótulo en castellano o este test falla.
const SIN_CONSUMO_FISCAL = new Set([
  'DEPOSIT_FIAT', 'DEPOSIT_CRYPTO', 'WITHDRAW_FIAT', 'STAKING_LOCK', 'STAKING_UNLOCK', 'LAUNCHPOOL_LOCK',
  'LAUNCHPOOL_UNLOCK', 'STAKING_REWARD', 'MINING_REWARD', 'LENDING_INTEREST', 'LENDING_INTEREST_LOCKED',
  'CASHBACK', 'AIRDROP', 'FORK', 'MARGIN_BORROW', 'IGNORED',
]);

describe('rotuloTipoFiscal: ningún tipo con consumo fiscal sale con su código (#717)', () => {
  for (const tipo of DB_OPERATION_TYPES.filter(t => !SIN_CONSUMO_FISCAL.has(t))) {
    it(tipo, () => {
      const rotulo = rotuloTipoFiscal({ tipo, activoRecibido: 'XRP', pagoComision: null });
      expect(rotulo).not.toBe(tipo);
      expect(rotulo).toMatch(/^[A-ZÁÉÍÓÚ][a-záéíóúñ ]+$/);
    });
  }

  it('la comisión de un traspaso interno sale como «Comisión»', () => {
    expect(rotuloTipoFiscal({ tipo: 'TRANSFER_INTERNAL', activoRecibido: null, pagoComision: null })).toBe('Comisión');
  });
});
