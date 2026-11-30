import { describe, expect, it } from 'vitest';
import { MAX_NOMBRE_ARCHIVO, normalizarNombreArchivo } from './nombreArchivo';

// Normalización del nombre de archivo de una importación (#659). Datos sintéticos.
describe('normalizarNombreArchivo', () => {
  it('deja intacto un nombre normal', () => {
    expect(normalizarNombreArchivo('historial-2024.csv')).toBe('historial-2024.csv');
  });

  it('quita rutas relativas y de Windows', () => {
    expect(normalizarNombreArchivo('../../etc/passwd.csv')).toBe('passwd.csv');
    expect(normalizarNombreArchivo('C:\\datos\\..\\a.csv')).toBe('a.csv');
  });

  it('quita caracteres de control y de dirección de texto', () => {
    expect(normalizarNombreArchivo('a\u0000b\nc\u202ed.csv')).toBe('abcd.csv');
    expect(normalizarNombreArchivo('a\u200eb\ufeff.csv')).toBe('ab.csv');
  });

  it('no deja nombres ocultos ni vacíos', () => {
    expect(normalizarNombreArchivo('..csv')).toBe('csv');
    expect(normalizarNombreArchivo('../')).toBe('archivo.csv');
    expect(normalizarNombreArchivo('\u0001\u0002')).toBe('archivo.csv');
  });

  it('acota la longitud conservando la extensión', () => {
    const r = normalizarNombreArchivo(`${'a'.repeat(500)}.csv`);
    expect(r).toHaveLength(MAX_NOMBRE_ARCHIVO);
    expect(r.endsWith('.csv')).toBe(true);
  });

  it('el HTML se conserva como texto (se escapa al mostrarlo, no al guardarlo)', () => {
    expect(normalizarNombreArchivo('<img src=x onerror=alert(1)>.csv')).toBe('<img src=x onerror=alert(1)>.csv');
  });
});
