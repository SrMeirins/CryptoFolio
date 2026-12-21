import type { FieldDefinition } from '../../api/portfolio'

// Disposición del paso 2 de «Nueva operación» (#551): los campos van en filas de
// dos, con cada pareja junta (activo y cantidad, origen y destino...) para no
// alargar el formulario. Lo opcional que no cambia el resultado (comisión de
// compras y ventas, hash y notas) va plegado en «Más datos».
export type Bloque = 'que' | 'cuanto' | 'cuando' | 'donde' | 'mas'
const POR_NOMBRE: Record<string, Bloque> = {
  asset: 'que', cost_asset: 'que', fee_asset: 'que', income_type: 'que',
  amount: 'cuanto', cost_amount: 'cuanto', price_eur: 'cuanto', fee_amount: 'cuanto',
  timestamp: 'cuando', perdida_justificada: 'cuando', from_wallet: 'donde', to_wallet: 'donde',
}
/** En traspasos y retiradas la comisión de red cambia lo que sale y su efecto fiscal: siempre a la vista (#676). */
const COMISION_A_LA_VISTA = new Set(['TRANSFER', 'WITHDRAW'])

export function bloqueDe(f: FieldDefinition, tipoId?: string): Bloque {
  const b = POR_NOMBRE[f.name]
  // Un campo obligatorio nunca va plegado: sin mapa, en «Qué».
  if (f.required) return b ?? 'que'
  if (!b) return 'mas'
  if ((f.name === 'fee_asset' || f.name === 'fee_amount') && !(tipoId && COMISION_A_LA_VISTA.has(tipoId))) return 'mas'
  return b
}

const PAREJA: Record<string, string> = { asset: 'amount', cost_asset: 'cost_amount', fee_asset: 'fee_amount', from_wallet: 'to_wallet' }

/**
 * Filas de campos a la vista, en el mismo orden en todos los tipos (#551): qué y
 * cuánto, dónde y cuándo. Cada pareja comparte fila; los sueltos se juntan de dos
 * en dos. La comisión de red suelta (traspaso, retirada) va junto a la fecha.
 */
export function filasDe(fields: readonly FieldDefinition[], tipoId: string): FieldDefinition[][] {
  const visibles = fields.filter(f => bloqueDe(f, tipoId) !== 'mas')
  const orden: Bloque[] = ['que', 'cuanto', 'donde', 'cuando']
  const comisionSuelta = !visibles.some(f => f.name === 'fee_asset')
  const peso = (f: FieldDefinition) => orden.indexOf(f.name === 'fee_amount' && comisionSuelta ? 'cuando' : bloqueDe(f, tipoId))
  const porNombre = new Map(visibles.map(f => [f.name, f]))
  const usados = new Set<string>()
  const unidades: FieldDefinition[][] = []
  for (const f of [...visibles].sort((a, b) => peso(a) - peso(b))) {
    if (usados.has(f.name)) continue
    // Una pareja va junta en el sitio del primero que aparezca (activo antes que cantidad).
    const par = PAREJA[f.name] ? porNombre.get(PAREJA[f.name]) : undefined
    const delPar = Object.entries(PAREJA).find(([, v]) => v === f.name)
    const previo = delPar ? porNombre.get(delPar[0]) : undefined
    if (par && !usados.has(par.name)) { unidades.push([f, par]); usados.add(f.name).add(par.name); continue }
    if (previo && !usados.has(previo.name)) { unidades.push([previo, f]); usados.add(f.name).add(previo.name); continue }
    unidades.push([f]); usados.add(f.name)
  }
  // Sueltos consecutivos, de dos en dos.
  const filas: FieldDefinition[][] = []
  const sueltos = new Set<number>()
  for (const u of unidades) {
    const ultima = filas.at(-1)
    if (u.length === 1 && ultima && ultima.length === 1 && sueltos.has(filas.length - 1)) { filas[filas.length - 1] = [ultima[0], u[0]]; sueltos.delete(filas.length - 1) }
    else { filas.push(u); if (u.length === 1) sueltos.add(filas.length - 1) }
  }
  return filas
}
