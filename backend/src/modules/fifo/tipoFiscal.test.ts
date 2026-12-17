import { describe, expect, it } from 'vitest';
import { tipoFiscal } from './lotPrimitives';

// Tipo fiscal del consumo de un lote (#708): solo la pérdida puede no computar.
describe('tipoFiscal', () => {
  it('ganancia y pérdida corrientes', () => {
    expect(tipoFiscal(10, false)).toBe('GAIN');
    expect(tipoFiscal(-10, false)).toBe('LOSS');
  });
  it('en una donación o una pérdida sin justificar, solo la pérdida es NO_COMPUTABLE', () => {
    expect(tipoFiscal(-10, true)).toBe('NO_COMPUTABLE');
    expect(tipoFiscal(10, true)).toBe('GAIN');
    expect(tipoFiscal(0, true)).toBe('GAIN');
  });
});
