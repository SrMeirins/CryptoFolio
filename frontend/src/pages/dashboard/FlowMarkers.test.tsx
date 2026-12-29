// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { FlowMarkerLayer } from './FlowMarkers'
import type { FlowBucket } from '../../utils/evolutionSummary'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { document.body.innerHTML = '' })

// Marcadores mensuales sintéticos: uno por mes.
const DIA = 86_400_000
const buckets = (n: number): FlowBucket[] => Array.from({ length: n }, (_, i) => {
  const x = Date.UTC(2025, i, 1)
  return { unit: 'month', start: x, anchor: { x, pct: 0, pnl: 0, value: 100, stepPct: null, deposit: 50, withdrawal: 0, live: false }, deposits: 50, withdrawals: 0, days: 1 }
})
const escala = { x: { scale: (v: number) => (v - Date.UTC(2025, 0, 1)) / DIA / 2 }, y: { scale: () => 10 } }

function montar(n: number) {
  const cont = document.body.appendChild(document.createElement('div'))
  act(() => {
    createRoot(cont).render(createElement('svg', null, createElement(FlowMarkerLayer, {
      xAxisMap: escala, yAxisMap: escala, offset: { top: 0, left: 0, width: 10_000, height: 100 }, width: 10_000, franja: true,
      buckets: buckets(n), yKey: 'value', colors: { up: 'g', down: 'r', ring: 'k', bg: 'w' }, active: null, onActivate: () => {}, intraday: false, currency: 'EUR',
    })))
  })
  return Array.from(cont.querySelectorAll<SVGCircleElement>('circle[data-marcador]'))
}
const tecla = (el: Element, key: string) => act(() => { el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })) })

describe('FlowMarkerLayer: tabulación itinerante (#749)', () => {
  it('con 12 marcadores solo uno es parada de Tab', () => {
    const m = montar(12)
    expect(m).toHaveLength(12)
    expect(m.filter(c => c.tabIndex === 0)).toHaveLength(1)
    expect(m.filter(c => c.getAttribute('tabindex') === '-1')).toHaveLength(11)
  })

  it('las flechas mueven el foco entre marcadores y Inicio y Fin van a los extremos', () => {
    const m = montar(5)
    act(() => m[0].focus())
    tecla(m[0], 'ArrowRight')
    expect(document.activeElement).toBe(m[1])
    tecla(m[1], 'ArrowRight')
    expect(document.activeElement).toBe(m[2])
    tecla(m[2], 'ArrowLeft')
    expect(document.activeElement).toBe(m[1])
    tecla(m[1], 'End')
    expect(document.activeElement).toBe(m[4])
    tecla(m[4], 'ArrowRight')
    expect(document.activeElement).toBe(m[4])
    tecla(m[4], 'Home')
    expect(document.activeElement).toBe(m[0])
  })

  it('la parada de Tab pasa al marcador enfocado', () => {
    const m = montar(4)
    act(() => m[2].focus())
    expect(m.map(c => c.tabIndex)).toEqual([-1, -1, 0, -1])
  })
})
