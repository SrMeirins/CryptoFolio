import type { FieldDefinition } from '../../api/portfolio'

// Los campos se agrupan por pregunta (#551): qué, cuánto, cuándo y dónde. Lo que no es
// obligatorio (comisión, exchange, hash y notas) va plegado en «Más datos».
export type Bloque = 'que' | 'cuanto' | 'cuando' | 'donde' | 'mas'
export const BLOQUES: Record<Bloque, string> = { que: 'Qué', cuanto: 'Cuánto', cuando: 'Cuándo', donde: 'Dónde', mas: 'Más datos' }
const POR_NOMBRE: Record<string, Bloque> = {
  asset: 'que', cost_asset: 'que', fee_asset: 'que', income_type: 'que',
  amount: 'cuanto', cost_amount: 'cuanto', price_eur: 'cuanto', fee_amount: 'cuanto',
  timestamp: 'cuando', from_wallet: 'donde', to_wallet: 'donde',
}
export function bloqueDe(f: FieldDefinition): Bloque {
  const b = POR_NOMBRE[f.name]
  // Un campo obligatorio nunca va plegado: sin mapa, en «Qué».
  if (f.required) return b ?? 'que'
  if (!b) return 'mas'
  // La comisión es opcional salvo en los tipos de comisión: plegada en «Más datos».
  if ((f.name === 'fee_asset' || f.name === 'fee_amount') && !f.required) return 'mas'
  return b
}

