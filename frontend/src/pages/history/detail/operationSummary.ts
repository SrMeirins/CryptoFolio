import { signedEur } from './fifoText'
import type { Figure, OperationFigures } from './operationFigures'

// Cabecera del detalle (#556): una sola cifra protagonista según el tipo de
// operación (el resultado en una venta, «Sin efecto fiscal» en un traspaso, el
// coste del lote en una compra), chips con lo secundario y las cifras que
// aplican. Nunca una cifra «No aplica». Funciones puras.

export type VerdictTone = 'positive' | 'negative' | 'neutral' | 'info'

export interface Verdict {
  tone: VerdictTone
  icon: 'gain' | 'loss' | 'neutral' | 'lot' | 'income'
  /** Qué es la cifra: «Ganancia patrimonial», «Lo traspasado»… */
  eyebrow: string
  value: string
  /** La cifra es una frase («Sin efecto fiscal»), no un importe. */
  isText: boolean
  /** Cómo se relacionan las cifras, para la ayuda de la cifra protagonista. */
  help: string | null
  chips: { text: string; tone: 'tax' | 'plain' }[]
}

export interface SummaryModel { verdict: Verdict; tiles: Figure[] }

const byKey = (m: OperationFigures, k: Figure['key']) => m.figures.find(f => f.key === k)

function verdictOf(m: OperationFigures): Verdict {
  const chips: Verdict['chips'] = m.side ? [{ text: `${m.side.label}: ${signedEur(m.side.value)}`, tone: 'tax' }] : []
  const base = { help: m.relation, chips }
  if (m.kind === 'traspaso') {
    return { ...base, tone: 'neutral', icon: 'neutral', eyebrow: 'Lo traspasado', value: 'Sin efecto fiscal', isText: true }
  }
  if (m.kind === 'transmision') {
    const r = byKey(m, 'resultado')!
    const tone = r.tone ?? 'neutral'
    const eyebrow = tone === 'positive' ? 'Ganancia patrimonial' : tone === 'negative' ? 'Pérdida patrimonial' : 'Resultado'
    return { ...base, tone, icon: tone === 'negative' ? 'loss' : tone === 'positive' ? 'gain' : 'neutral', eyebrow, value: r.value ?? '', isText: false }
  }
  if (m.kind === 'rendimiento') {
    return { ...base, chips: [{ text: 'Cuenta como rendimiento en Fiscal', tone: 'plain' }, ...chips],
      tone: 'info', icon: 'income', eyebrow: 'Rendimiento: valor al recibirlo', value: byKey(m, 'coste')?.value ?? '', isText: false }
  }
  if (m.kind === 'lote') {
    return { ...base, chips: [{ text: 'Sin resultado hasta que vendas', tone: 'plain' }, ...chips],
      tone: 'info', icon: 'lot', eyebrow: 'Abre un lote con coste', value: byKey(m, 'coste')?.value ?? '', isText: false }
  }
  return { ...base, tone: 'neutral', icon: 'neutral', eyebrow: 'Esta operación', value: 'Sin efecto fiscal', isText: true,
    chips: [{ text: 'No abre ni consume lotes FIFO', tone: 'plain' }] }
}

/** Cifras de apoyo: las que tienen valor y no están ya en la cifra protagonista ni en un chip. */
function tilesOf(m: OperationFigures): Figure[] {
  const hidden = new Set<Figure['key']>(['importe'])
  if (m.kind === 'transmision' || m.kind === 'traspaso' || m.kind === 'lote') hidden.add('resultado')
  if (m.kind === 'lote' || m.kind === 'rendimiento') hidden.add('coste')
  if (m.kind === 'rendimiento') hidden.add('resultado')
  return m.figures.filter(f => f.value !== null && !hidden.has(f.key))
}

export function operationSummary(m: OperationFigures): SummaryModel {
  return { verdict: verdictOf(m), tiles: tilesOf(m) }
}
