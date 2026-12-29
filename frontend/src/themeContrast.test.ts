import { describe, expect, it } from 'vitest'
import css from './index.css?raw'
import { contrastRatio } from './utils/contrast'

// Contraste de la paleta del tema (#198): cada color de texto sobre cada
// fondo, en ambos temas, debe alcanzar WCAG AA para texto normal (4,5:1).

function themeVars(selector: RegExp): Record<string, string> {
  const block = css.match(selector)?.[1] ?? ''
  return Object.fromEntries([...block.matchAll(/--cf-([\w-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)].map(m => [m[1], m[2]]))
}

const THEMES = {
  oscuro: themeVars(/:root\[data-theme='dark'\]\s*\{([^}]*)\}/),
  claro: themeVars(/:root\[data-theme='light'\]\s*\{([^}]*)\}/),
}

const TEXTS = ['fg', 'fg-muted', 'fg-subtle', 'brand', 'positive', 'negative', 'warning', 'info']
const BACKGROUNDS = ['bg-primary', 'bg-secondary', 'bg-card', 'bg-tertiary']

describe('contraste de la paleta (#198)', () => {
  for (const [theme, vars] of Object.entries(THEMES)) {
    it(`tema ${theme}: define todos los colores`, () => {
      for (const name of [...TEXTS, ...BACKGROUNDS]) expect(vars[name], `--cf-${name}`).toBeDefined()
    })

    for (const text of TEXTS) {
      for (const bg of BACKGROUNDS) {
        it(`tema ${theme}: ${text} sobre ${bg} ≥ 4,5:1`, () => {
          expect(contrastRatio(vars[text], vars[bg])).toBeGreaterThanOrEqual(4.5)
        })
      }
    }
  }
})

describe('texto sobre fondos sólidos (#198)', () => {
  for (const [theme, vars] of Object.entries(THEMES)) {
    it(`tema ${theme}: on-brand sobre brand-solid ≥ 4,5:1 (botones primarios)`, () => {
      expect(contrastRatio(vars['on-brand'], vars['brand-solid'])).toBeGreaterThanOrEqual(4.5)
    })
    for (const [fg, bg] of [['on-warning', 'warning'], ['on-positive', 'positive'], ['on-negative', 'negative']]) {
      it(`tema ${theme}: ${fg} sobre ${bg} ≥ 4,5:1 (botones sólidos)`, () => {
        expect(contrastRatio(vars[fg], vars[bg])).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
})

// Botón «Nueva operación» y acciones del diálogo (#551): morado de acento. En
// oscuro se oscurece con color-mix (sin un hex nuevo); se replica la mezcla aquí.
function mezclaConNegro(hex: string, pct: number): string {
  const h = hex.replace('#', '')
  return '#' + [0, 2, 4].map(i => Math.round(parseInt(h.slice(i, i + 2), 16) * pct / 100).toString(16).padStart(2, '0')).join('')
}
function colorAccion(theme: 'oscuro' | 'claro'): string {
  const sel = theme === 'oscuro' ? /:root\[data-theme='dark'\]\s*\{([^}]*)\}/ : /:root\[data-theme='light'\]\s*\{([^}]*)\}/
  const bloque = css.match(sel)?.[1] ?? ''
  const valor = bloque.match(/--cf-accion:\s*([^;]+);/)?.[1].trim() ?? ''
  const purpura = THEMES[theme]['accent-purple']
  if (valor === 'var(--cf-accent-purple)') return purpura
  const mezcla = valor.match(/^color-mix\(in srgb, var\(--cf-accent-purple\) (\d+)%, #000\)$/)
  if (!mezcla) throw new Error(`--cf-accion inesperado: ${valor}`)
  return mezclaConNegro(purpura, Number(mezcla[1]))
}

describe('botón de acción morado (#551)', () => {
  for (const theme of ['oscuro', 'claro'] as const) {
    it(`tema ${theme}: on-accion sobre accion ≥ 4,5:1`, () => {
      expect(contrastRatio(THEMES[theme]['on-accion'], colorAccion(theme))).toBeGreaterThanOrEqual(4.5)
    })
    it(`tema ${theme}: el botón se distingue del fondo de la tarjeta (≥ 3:1)`, () => {
      expect(contrastRatio(colorAccion(theme), THEMES[theme]['bg-card'])).toBeGreaterThanOrEqual(3)
    })
  }
})

// Bordes de control y ejes de gráfico (#747): WCAG 1.4.11 pide 3:1 para el borde
// de un campo; el texto de los ejes, 4,5:1.
describe('bordes de control y ejes de gráfico (#747)', () => {
  for (const [theme, vars] of Object.entries(THEMES)) {
    for (const bg of ['bg-card', 'bg-tertiary']) {
      it(`tema ${theme}: border-control sobre ${bg} ≥ 3:1`, () => {
        expect(contrastRatio(vars['border-control'], vars[bg])).toBeGreaterThanOrEqual(3)
      })
    }
    for (const bg of ['bg-card', 'bg-tertiary']) {
      it(`tema ${theme}: negative (borde de campo con error) sobre ${bg} ≥ 3:1`, () => {
        expect(contrastRatio(vars['negative'], vars[bg])).toBeGreaterThanOrEqual(3)
      })
      it(`tema ${theme}: brand (borde y anillo de foco) sobre ${bg} ≥ 3:1`, () => {
        expect(contrastRatio(vars['brand'], vars[bg])).toBeGreaterThanOrEqual(3)
      })
    }
    for (const eje of ['chart-axis', 'chart-axis-muted']) {
      it(`tema ${theme}: ${eje} sobre bg-card ≥ 4,5:1`, () => {
        expect(contrastRatio(vars[eje], vars['bg-card'])).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
})

describe('contrastRatio', () => {
  it('blanco sobre negro es 21:1 y un color consigo mismo 1:1', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5)
    expect(contrastRatio('#123456', '#123456')).toBeCloseTo(1, 5)
    expect(contrastRatio('#fff', '#000')).toBeCloseTo(21, 5)
  })
})
