import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

// Guarda de #716: los importes se redondean con utils/redondeo.ts, no con
// copias locales de `Math.round(n * 100) / 100`, que fallan con 1,005 y no
// son simétricas con los negativos.
const SRC = join(__dirname, '..');
const COPIA = /Math\.round\([^\n]*\*\s*(100|10_?000)\s*\)\s*\/\s*(100|10_?000)\b|\b(round2|round4|r2)\s*=/;

function fuentes(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) return fuentes(ruta);
    return /\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [ruta] : [];
  });
}

describe('un único redondeo en el backend (#716)', () => {
  it('ningún fichero lleva su propia copia del redondeo', () => {
    const conCopia = fuentes(SRC)
      .filter(ruta => !ruta.endsWith(join('utils', 'redondeo.ts')))
      .filter(ruta => COPIA.test(readFileSync(ruta, 'utf8')))
      .map(ruta => ruta.slice(SRC.length + 1));
    expect(conCopia).toEqual([]);
  });
});
