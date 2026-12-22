import { describe, expect, it } from 'vitest';
import { esNombreRepetido, mensajeNombreRepetido, renombrarDuplicados } from './nombres';
import { avisoRenombradas } from './avisoRenombradas';

// Nombres de wallet sin distinguir mayúsculas (#722). Datos sintéticos.
describe('renombrarDuplicados', () => {
  const fila = (id: string, name: string, created_at: string, is_system = false) => ({ id, name, created_at, is_system });

  it('conserva la del sistema o la más antigua y numera las demás sin chocar', () => {
    const { filas, renombrados } = renombrarDuplicados([
      fila('a', 'aud ledger', '2024-02-01T00:00:00Z'),
      fila('b', 'AUD Ledger', '2024-01-01T00:00:00Z'),
      fila('c', 'Aud Ledger', '2024-03-01T00:00:00Z'),
      fila('d', 'aud ledger (2)', '2024-04-01T00:00:00Z'),
      fila('e', 'bitvavo', '2020-01-01T00:00:00Z'),
      fila('f', 'Bitvavo', '2025-01-01T00:00:00Z', true),
      fila('g', 'Otra', '2024-01-01T00:00:00Z'),
    ]);
    expect(filas.map(f => f.name)).toEqual(['aud ledger (3)', 'AUD Ledger', 'Aud Ledger (4)', 'aud ledger (2)', 'bitvavo (2)', 'Bitvavo', 'Otra']);
    expect(renombrados).toEqual([
      { id: 'e', anterior: 'bitvavo', nuevo: 'bitvavo (2)' },
      { id: 'a', anterior: 'aud ledger', nuevo: 'aud ledger (3)' },
      { id: 'c', anterior: 'Aud Ledger', nuevo: 'Aud Ledger (4)' },
    ]);
  });

  it('sin duplicados no toca nada', () => {
    const filas = [fila('a', 'Uno', '2024-01-01'), fila('b', 'Dos', '2024-01-01')];
    expect(renombrarDuplicados(filas)).toEqual({ filas, renombrados: [] });
  });
});

describe('errores de nombre repetido', () => {
  it('reconoce solo las restricciones de nombre de wallets', () => {
    expect(esNombreRepetido({ code: '23505', constraint: 'wallets_nombre_sin_caja' })).toBe(true);
    expect(esNombreRepetido({ code: '23505', constraint: 'wallets_name_key' })).toBe(true);
    expect(esNombreRepetido({ code: '23505', constraint: 'wallet_addresses_pkey' })).toBe(false);
    expect(esNombreRepetido(new Error('x'))).toBe(false);
  });
  it('el mensaje cita la wallet que ya existe', () => {
    expect(mensajeNombreRepetido('AUD Ledger')).toBe('Ya existe la wallet «AUD Ledger»: elige otro nombre (no se distinguen mayúsculas y minúsculas)');
  });
});

describe('avisoRenombradas', () => {
  it('sin renombradas no hay aviso', () => {
    expect(avisoRenombradas([])).toEqual([]);
  });
  it('una: en singular, con el nombre anterior y el nuevo', () => {
    expect(avisoRenombradas([{ anterior: 'aud ledger', nuevo: 'aud ledger (2)' }])).toEqual([{
      id: 'wallets-renombradas', type: 'info', category: 'Wallets', count: 1,
      message: 'Una wallet repetía el nombre de otra con distinta caja y se ha renombrado: «aud ledger» ahora es «aud ledger (2)». Sus operaciones no cambian. Puedes darle otro nombre en Ajustes, sección Wallets.',
    }]);
  });
  it('varias: en plural y con las tres primeras', () => {
    const [aviso] = avisoRenombradas(['a', 'b', 'c', 'd', 'e'].map(n => ({ anterior: n, nuevo: `${n} (2)` })));
    expect(aviso.count).toBe(5);
    expect(aviso.message).toMatch(/^5 wallets repetían .*se han renombrado: «a» ahora es «a \(2\)», «b» ahora es «b \(2\)», «c» ahora es «c \(2\)» \(y 2 más\)\./);
  });
});
