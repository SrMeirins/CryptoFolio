import { describe, expect, it } from 'vitest';
import { agruparDeficits, textoDeficitOperacion } from './avisoDeficit';

// Déficits de una operación sumados por activo (#847): el principal de una
// devolución de margen (sin efecto) y sus intereses dan un solo aviso.
describe('agruparDeficits y textoDeficitOperacion (#847)', () => {
  it('suma por operación y activo y separa la parte sin efecto', () => {
    expect(agruparDeficits([
      { txId: 'a', asset: 'AAA', missing: 100, efecto: 'ninguno' },
      { txId: 'a', asset: 'AAA', missing: 1, efecto: 'coste_cero' },
      { txId: 'a', asset: 'BNB', missing: 0.5 },
      { txId: 'b', asset: 'AAA', missing: 2, efecto: 'coste_cero' },
      { txId: 'b', asset: 'AAA', missing: 3, efecto: 'sin_computar' },
    ])).toEqual([
      { txId: 'a', asset: 'AAA', missing: 101, sinEfecto: 100, efecto: 'coste_cero' },
      { txId: 'a', asset: 'BNB', missing: 0.5, sinEfecto: 0.5, efecto: 'ninguno' },
      // Si una parte no se computó, el aviso lo dice aunque otra sí.
      { txId: 'b', asset: 'AAA', missing: 5, sinEfecto: 0, efecto: 'sin_computar' },
    ]);
  });

  it('el texto dice cuánto no tiene efecto y qué se hizo con el resto', () => {
    expect(textoDeficitOperacion({ asset: 'AAA', missing: 101, sinEfecto: 100, efecto: 'coste_cero' }))
      .toBe('Lotes insuficientes: faltan 101 AAA en tu historial (100 sin efecto en Fiscal). El resto se ha computado con coste 0. Suele faltar importar operaciones anteriores o de otra wallet.');
    expect(textoDeficitOperacion({ asset: 'AAA', missing: 2.5, efecto: 'sin_computar' }))
      .toMatch(/^Lotes insuficientes: faltan 2,5 AAA en tu historial\. Esa parte no se ha computado/);
    // Todo sin efecto (un traspaso): sin desglose.
    expect(textoDeficitOperacion({ asset: 'AAA', missing: 5, sinEfecto: 5, efecto: 'ninguno' }))
      .toBe('Lotes insuficientes: faltan 5 AAA en tu historial. Suele faltar importar operaciones anteriores o de otra wallet.');
  });
});
