import { describe, expect, it } from 'vitest';
import { redondear, redondearEur, repartirRedondeo } from './redondeo';

// Redondeo de importes (#716): un único redondeo para todo el backend.
describe('redondearEur', () => {
  it('redondea la mitad alejándose de cero, también en los casos que falla Math.round(n * 100) / 100', () => {
    expect(redondearEur(1.005)).toBe(1.01);
    expect(redondearEur(2.675)).toBe(2.68);
    expect(redondearEur(1.255)).toBe(1.26);
    expect(redondearEur(0.125)).toBe(0.13);
    expect(redondearEur(1.004)).toBe(1);
  });

  it('es simétrico con los negativos', () => {
    for (const n of [1.005, 2.675, 0.125, 0.005, 10.5, 213.835, 1234.565]) expect(redondearEur(-n)).toBe(-redondearEur(n));
    expect(redondearEur(-0.005)).toBe(-0.01);
  });

  it('no devuelve -0 y deja intactos los valores no finitos', () => {
    expect(Object.is(redondearEur(-0.001), 0)).toBe(true);
    expect(redondearEur(Number.NaN)).toBeNaN();
    expect(redondearEur(Infinity)).toBe(Infinity);
  });

  it('respeta los importes grandes y los ya redondeados', () => {
    expect(redondearEur(123456789.125)).toBe(123456789.13);
    expect(redondearEur(0.1 + 0.2)).toBe(0.3);
    expect(redondearEur(42)).toBe(42);
  });

  it('redondear admite otros decimales', () => {
    expect(redondear(1.0005, 3)).toBe(1.001);
    expect(redondear(-2.5, 0)).toBe(-3);
  });
});

describe('repartirRedondeo', () => {
  it('la suma de las partes es el total redondeado, no la suma de redondeos', () => {
    const v = [0.004, 0.004, 0.004, 0.004];
    const r = repartirRedondeo(v);
    expect(r.reduce((s, x) => s + x, 0)).toBeCloseTo(redondearEur(0.016), 10);
    expect(r).toEqual([0, 0.01, 0, 0.01]);
  });

  it('cada parte se aleja menos de un céntimo de su valor', () => {
    const v = [10.336, -3.334, 7.115, 0.006, -1.999, 2.2251];
    const r = repartirRedondeo(v);
    r.forEach((x, i) => expect(Math.abs(x - v[i])).toBeLessThan(0.01));
    expect(redondearEur(r.reduce((s, x) => s + x, 0))).toBe(redondearEur(v.reduce((s, x) => s + x, 0)));
    r.forEach(x => expect(x).toBe(redondearEur(x)));
  });

  it('vacío da vacío', () => {
    expect(repartirRedondeo([])).toEqual([]);
  });
});
