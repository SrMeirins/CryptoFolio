import { describe, expect, it } from 'vitest';
import { tipoFiscal } from './lotPrimitives';

// Tipo fiscal del consumo de un lote (#708).
describe('tipoFiscal', () => {
  it('ganancia y pérdida corrientes', () => {
    expect(tipoFiscal(10, 'nada')).toBe('GAIN');
    expect(tipoFiscal(0, 'nada')).toBe('GAIN');
    expect(tipoFiscal(-10, 'nada')).toBe('LOSS');
  });
  it('en una donación, solo la pérdida es NO_COMPUTABLE', () => {
    expect(tipoFiscal(-10, 'perdida')).toBe('NO_COMPUTABLE');
    expect(tipoFiscal(10, 'perdida')).toBe('GAIN');
    expect(tipoFiscal(0, 'perdida')).toBe('GAIN');
  });
  it('en una pérdida sin justificar nada computa, tampoco un lote de coste 0', () => {
    expect(tipoFiscal(-10, 'todo')).toBe('NO_COMPUTABLE');
    expect(tipoFiscal(0, 'todo')).toBe('NO_COMPUTABLE');
  });
});
