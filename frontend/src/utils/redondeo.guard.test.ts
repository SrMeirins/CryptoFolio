import { describe, expect, it } from 'vitest'

// Guarda de #716: los importes se redondean con utils/redondeo.ts, no con
// copias locales de `Math.round(n * 100) / 100`, que fallan con 1,005 y no
// son simétricas con los negativos.
const FUENTES = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

const COPIA = /Math\.round\([^\n]*\*\s*(100|10_?000)\s*\)\s*\/\s*(100|10_?000)\b|\b(round2|round4|r2)\s*=/

describe('un único redondeo en el frontend (#716)', () => {
  it('ningún fichero lleva su propia copia del redondeo', () => {
    const conCopia = Object.entries(FUENTES)
      .filter(([ruta]) => !/\.test\.tsx?$/.test(ruta) && !ruta.endsWith('/utils/redondeo.ts'))
      .filter(([, src]) => COPIA.test(src))
      .map(([ruta]) => ruta)
    expect(conCopia).toEqual([])
  })
})
