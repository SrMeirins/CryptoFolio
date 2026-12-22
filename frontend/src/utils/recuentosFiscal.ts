import type { FiscalSummary } from '../pages/fiscal/types'

// Recuentos del ejercicio en Fiscal (#718). Una operación es una transacción y
// un activo; los lotes FIFO que consume y los cobros de rendimientos son otros
// conceptos y llevan su rótulo y su cifra: no se suman bajo «Operaciones».

export interface Recuento { key: 'ops' | 'lotes' | 'cobros'; label: string; value: number }

export function recuentosEjercicio(s: Pick<FiscalSummary, 'numOperacionesPatrimoniales' | 'numLotesConsumidos' | 'numRendimientos'>): Recuento[] {
  return [
    { key: 'ops', label: 'Operaciones', value: s.numOperacionesPatrimoniales },
    ...(s.numLotesConsumidos !== undefined ? [{ key: 'lotes' as const, label: 'Lotes consumidos', value: s.numLotesConsumidos }] : []),
    ...(s.numRendimientos > 0 ? [{ key: 'cobros' as const, label: 'Cobros de rendimientos', value: s.numRendimientos }] : []),
  ]
}
