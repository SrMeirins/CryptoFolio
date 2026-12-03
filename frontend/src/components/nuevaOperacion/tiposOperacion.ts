import type { OperationType } from '../../api/portfolio'
import { OP_META } from '../../constants/operations'

// Paso 1 de «Nueva operación» (#551): grupos de tipos, buscador, recientes y
// nombre fiscal unificado (#488). La transferencia entre wallets propias se llama
// «Transferencia», como en el catálogo de nombres; «Traspaso» es solo el retiro a una wallet propia.

export type GrupoTipo = 'compras' | 'ventas' | 'movimientos' | 'ingresos'

export const GRUPOS: readonly { id: GrupoTipo; label: string }[] = [
  { id: 'compras', label: 'Compras' },
  { id: 'ventas', label: 'Ventas' },
  { id: 'movimientos', label: 'Movimientos' },
  { id: 'ingresos', label: 'Ingresos' },
]

// Airdrop y fork entran como adquisición en el catálogo, pero para quien
// registra son ingresos: no se compran.
const COMO_INGRESO = new Set(['AIRDROP', 'FORK'])

/** Grupo con el que se filtra un tipo: por su categoría, salvo airdrop y fork. */
export function grupoDe(op: Pick<OperationType, 'id' | 'category'>): GrupoTipo {
  if (COMO_INGRESO.has(op.id)) return 'ingresos'
  switch (op.category) {
    case 'ACQUISITION': return 'compras'
    case 'DISPOSITION': return 'ventas'
    case 'INCOME': return 'ingresos'
    default: return 'movimientos'
  }
}

/** Nombre fiscal del tipo, el mismo que en Historial y Fiscal (#488): lo que es, no cómo se registra. */
export function nombreFiscal(op: Pick<OperationType, 'id' | 'label'>): string {
  if (op.id === 'BUY_CRYPTO' || op.id === 'SELL_CRYPTO') return 'Permuta'
  return OP_META[op.id]?.label ?? op.label
}

/** Minúsculas y sin tildes, para que «perdida» encuentre «Pérdida». */
export function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim()
}

/** Tipos que coinciden con la búsqueda (en nombre, nombre fiscal y descripción) y el grupo. */
export function filtrarTipos(ops: readonly OperationType[], busqueda: string, grupo: GrupoTipo | null): OperationType[] {
  const q = normalizar(busqueda)
  return ops.filter(op => {
    if (op.editOnly) return false
    if (grupo && grupoDe(op) !== grupo) return false
    if (!q) return true
    return normalizar(`${op.label} ${nombreFiscal(op)} ${op.description} ${op.badge}`).includes(q)
  })
}

const CLAVE_RECIENTES = 'cryptofolio.nuevaOperacion.recientes'
const MAX_RECIENTES = 3

/** Tipos usados hace poco, el último primero. Sin almacenamiento, lista vacía. */
export function leerRecientes(): string[] {
  try {
    const valor: unknown = JSON.parse(localStorage.getItem(CLAVE_RECIENTES) ?? '[]')
    return Array.isArray(valor) ? valor.filter((v): v is string => typeof v === 'string').slice(0, MAX_RECIENTES) : []
  } catch { return [] }
}

/** Lista de recientes con `id` delante y sin repetidos. */
export function conReciente(actuales: readonly string[], id: string): string[] {
  return [id, ...actuales.filter(x => x !== id)].slice(0, MAX_RECIENTES)
}

export function guardarReciente(id: string): void {
  try { localStorage.setItem(CLAVE_RECIENTES, JSON.stringify(conReciente(leerRecientes(), id))) } catch { /* sin almacenamiento: no se recuerda */ }
}

/** Campos (activo y cantidad) de lo que sale de la wallet, si la operación saca algo; null si solo entra. */
export function campoDeSalida(op: Pick<OperationType, 'id' | 'fifoEffect'>): { asset: string; amount: string } | null {
  if (op.id === 'BUY_CRYPTO') return { asset: 'cost_asset', amount: 'cost_amount' }
  if (op.id === 'FEE_NETWORK' || op.id === 'FEE_EXCHANGE') return { asset: 'fee_asset', amount: 'fee_amount' }
  if (['CLOSE_LOT', 'REDUCE_LOT', 'OPEN_AND_CLOSE_LOT', 'MOVE_LOT'].includes(op.fifoEffect)) return { asset: 'asset', amount: 'amount' }
  return null
}

/** Compra y venta con EUR: el importe en euros se sugiere con el precio del día (#551). */
export const FIAT_CON_IMPORTE: ReadonlySet<string> = new Set(['BUY_FIAT', 'SELL_FIAT'])
