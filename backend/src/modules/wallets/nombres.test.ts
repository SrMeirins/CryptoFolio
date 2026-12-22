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

  it('recorta la base para no pasar de 100 caracteres con el sufijo, con nombres de 99 y 100', () => {
    const cien = 'Á'.repeat(100)
    const noventaYNueve = 'b'.repeat(99)
    const { filas } = renombrarDuplicados([
      fila('a', cien, '2024-01-01'), fila('b', cien.toLowerCase(), '2024-02-01'),
      fila('c', noventaYNueve, '2024-01-01'), fila('d', ` ${noventaYNueve.toUpperCase()} `, '2024-02-01'),
    ])
    expect(filas.map(f => f.name)).toEqual([cien, 'á'.repeat(96) + ' (2)', noventaYNueve, 'B'.repeat(96) + ' (2)'])
    for (const f of filas) expect(Array.from(f.name).length).toBeLessThanOrEqual(100)
  })

  it('los espacios de los extremos no distinguen nombres, y usa la clave que se le pase (la de la BD)', () => {
    expect(renombrarDuplicados([fila('a', 'Ledger', '2024-01-01'), fila('b', 'Ledger  ', '2024-02-01')]).filas[1].name).toBe('Ledger (2)')
    // Con una clave que no pliega «Á» (lower() de una BD en locale C), no son el mismo nombre.
    const soloAscii = (n: string) => n.trim().replace(/[A-Z]/g, c => c.toLowerCase())
    expect(renombrarDuplicados([fila('a', 'ÁRBOL', '2024-01-01'), fila('b', 'árbol', '2024-02-01')], soloAscii).renombrados).toEqual([])
  })

  it('sin duplicados no toca nada', () => {
    const filas = [fila('a', 'Uno', '2024-01-01'), fila('b', 'Dos', '2024-01-01')];
    expect(renombrarDuplicados(filas)).toEqual({ filas, renombrados: [] });
  });
});

describe('errores de nombre repetido', () => {
  it('reconoce solo las restricciones de nombre de wallets', () => {
    expect(esNombreRepetido({ code: '23505', constraint: 'wallets_nombre_sin_caja' })).toBe(true);
    expect(esNombreRepetido({ code: '23505', constraint: 'wallets_name_key' })).toBe(true);
    // La de las bases de las versiones 0.0.x (legado/005).
    expect(esNombreRepetido({ code: '23505', constraint: 'wallets_name_unique' })).toBe(true);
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
