import { describe, expect, it } from 'vitest';
import { rotuloTipoFiscal } from './tipoFiscal';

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

  it('resto de tipos en castellano; un tipo desconocido, tal cual', () => {
    expect(rotuloTipoFiscal({ tipo: 'FEE_EXCHANGE', activoRecibido: null, pagoComision: null })).toBe('Comisión');
    expect(rotuloTipoFiscal({ tipo: 'LOST', activoRecibido: null, pagoComision: null })).toBe('Pérdida');
    expect(rotuloTipoFiscal({ tipo: 'OTRO', activoRecibido: null, pagoComision: null })).toBe('OTRO');
  });
});
