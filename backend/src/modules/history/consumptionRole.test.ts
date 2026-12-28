import { describe, expect, it } from 'vitest';
import { consumptionRole, feePaymentEffect } from './consumptionRole';

// Papel de cada consumo FIFO (#405).
describe('consumptionRole (#405)', () => {
  it('retiro y transferencia: traslado sin efecto fiscal; con efecto, comisión de red', () => {
    expect(consumptionRole('WITHDRAW', 'ONDO', 'NONE')).toBe('traslado');
    expect(consumptionRole('WITHDRAW', 'ONDO', 'GAIN')).toBe('comision_red');
    expect(consumptionRole('TRANSFER_INTERNAL', 'XRP', 'NONE')).toBe('traslado');
    expect(consumptionRole('STAKING_LOCK', 'ETH', 'NONE')).toBe('traslado');
  });

  it('ventas, y compras de fiat como venta; compra con cripto como permuta', () => {
    expect(consumptionRole('SELL', 'BTC', 'GAIN')).toBe('venta');
    expect(consumptionRole('SELL_CRYPTO', 'BTC', 'LOSS')).toBe('venta');
    expect(consumptionRole('BUY', 'EUR', 'GAIN')).toBe('venta');
    expect(consumptionRole('BUY_CRYPTO', 'XRP', 'GAIN')).toBe('permuta');
  });

  it('comisiones, pérdidas, donaciones y margen', () => {
    expect(consumptionRole('FEE_EXCHANGE', 'BNB', 'GAIN')).toBe('comision');
    expect(consumptionRole('LOST', 'LUNC', 'LOSS')).toBe('perdida');
    expect(consumptionRole('GIFT_SENT', 'XRP', 'GAIN')).toBe('donacion');
    expect(consumptionRole('MARGIN_REPAY', 'USDT', 'NONE')).toBe('devolucion_margen');
    expect(consumptionRole('MARGIN_REPAY', 'USDT', 'LOSS')).toBe('intereses_margen');
    // Comisión de la devolución (#879): en otro activo es una comisión; en el mismo, va con los intereses.
    expect(consumptionRole('MARGIN_REPAY', 'BTC', 'GAIN', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: null })).toBe('comision');
    expect(consumptionRole('MARGIN_REPAY', 'BTC', 'GAIN', { consumedAsset: 'BTC', feeAsset: 'BNB', costAsset: null })).toBe('intereses_margen');
    expect(consumptionRole('MARGIN_REPAY', 'BTC', 'GAIN', { consumedAsset: 'BTC', feeAsset: 'BTC', costAsset: null })).toBe('intereses_margen');
    expect(consumptionRole('MARGIN_REPAY', 'BTC', 'NONE', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: null })).toBe('devolucion_margen');
    expect(consumptionRole('AIRDROP', 'X', 'NONE')).toBe('otro');
  });

  it('reubicación del FIFO global (#476): consumo sin efecto fiscal en una transmisión', () => {
    expect(consumptionRole('SELL', 'BTC', 'NONE')).toBe('reubicacion');
    expect(consumptionRole('BUY_CRYPTO', 'XRP', 'NONE')).toBe('reubicacion');
    expect(consumptionRole('FEE_EXCHANGE', 'BNB', 'NONE')).toBe('reubicacion');
    expect(consumptionRole('LOST', 'X', 'NONE')).toBe('reubicacion');
    // Un traslado sigue siendo traslado.
    expect(consumptionRole('WITHDRAW', 'BTC', 'NONE')).toBe('traslado');
  });

  it('comisión en un tercer activo dentro de una compra o venta (#556): pago de comisión', () => {
    // Venta de XRP por EUR con comisión en BNB: el consumo de BNB.
    expect(consumptionRole('SELL', 'XRP', 'GAIN', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: 'EUR' })).toBe('comision');
    // Compra de XRP con USDT y comisión en BNB.
    expect(consumptionRole('BUY', 'XRP', 'LOSS', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: 'USDT' })).toBe('comision');
    // Lo que entrega el par sigue con su papel.
    expect(consumptionRole('SELL', 'XRP', 'GAIN', { consumedAsset: 'XRP', feeAsset: 'BNB', costAsset: 'EUR' })).toBe('venta');
    expect(consumptionRole('BUY', 'XRP', 'GAIN', { consumedAsset: 'USDT', feeAsset: 'BNB', costAsset: 'USDT' })).toBe('permuta');
    // Comisión en el propio activo del par: no hay consumo aparte.
    expect(consumptionRole('SELL', 'XRP', 'GAIN', { consumedAsset: 'XRP', feeAsset: 'XRP', costAsset: 'EUR' })).toBe('venta');
    expect(consumptionRole('BUY', 'XRP', 'GAIN', { consumedAsset: 'USDT', feeAsset: 'USDT', costAsset: 'USDT' })).toBe('permuta');
    // Sin efecto fiscal sigue siendo reubicación.
    expect(consumptionRole('SELL', 'XRP', 'NONE', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: 'EUR' })).toBe('reubicacion');
  });
});

// Efecto del pago de comisión (#669): la misma regla para el detalle, Fiscal y el PDF.
describe('feePaymentEffect (#669)', () => {
  it('compra: se suma al coste; venta y compra de fiat: se resta de lo obtenido', () => {
    expect(feePaymentEffect('BUY', 'XRP', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: 'USDT' })).toBe('coste');
    expect(feePaymentEffect('SELL', 'XRP', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: 'EUR' })).toBe('obtenido');
    expect(feePaymentEffect('BUY', 'EUR', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: 'XRP' })).toBe('obtenido');
    // Vender euros por cripto es una compra: el FIFO suma el BNB al coste de lo recibido.
    expect(feePaymentEffect('SELL', 'EUR', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: 'XRP' })).toBe('coste');
  });

  it('sin pago de comisión aparte: null', () => {
    // Lo que entrega el par.
    expect(feePaymentEffect('SELL', 'XRP', { consumedAsset: 'XRP', feeAsset: 'BNB', costAsset: 'EUR' })).toBeNull();
    expect(feePaymentEffect('BUY', 'XRP', { consumedAsset: 'USDT', feeAsset: 'BNB', costAsset: 'USDT' })).toBeNull();
    // Comisión en el propio activo del par, sin comisión o en otra operación.
    expect(feePaymentEffect('SELL', 'XRP', { consumedAsset: 'XRP', feeAsset: 'XRP', costAsset: 'EUR' })).toBeNull();
    expect(feePaymentEffect('SELL', 'XRP', { consumedAsset: 'BNB', feeAsset: null, costAsset: 'EUR' })).toBeNull();
    expect(feePaymentEffect('FEE_EXCHANGE', 'BNB', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: null })).toBeNull();
  });

  it('devolución de margen (#879): la comisión en otro activo es una transmisión aparte; en el mismo, no se distingue', () => {
    expect(feePaymentEffect('MARGIN_REPAY', 'BTC', { consumedAsset: 'BNB', feeAsset: 'BNB', costAsset: null })).toBe('aparte');
    expect(feePaymentEffect('MARGIN_REPAY', 'BTC', { consumedAsset: 'BTC', feeAsset: 'BTC', costAsset: null })).toBeNull();
    expect(feePaymentEffect('MARGIN_REPAY', 'BTC', { consumedAsset: 'BTC', feeAsset: 'BNB', costAsset: null })).toBeNull();
  });
});
