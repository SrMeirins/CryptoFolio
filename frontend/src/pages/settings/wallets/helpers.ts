import { Shield, Smartphone, Building2, Landmark } from 'lucide-react'
import type { Network } from '../../../api/portfolio'
import { fieldClasses } from '../../../components/ui/classes'
import { formatNumber } from '../../../utils/format'

export const OTHER_NETWORK = '__other__'

/** Colores de wallet con su nombre (#525): el nombre lo lee el lector de pantalla y sale en la ayuda. */
export const NAMED_COLORS: readonly { hex: string; name: string }[] = [
  { hex: '#6366f1', name: 'Índigo' },
  { hex: '#00c896', name: 'Verde' },
  { hex: '#e74c3c', name: 'Rojo' },
  { hex: '#f39c12', name: 'Naranja' },
  { hex: '#3498db', name: 'Azul' },
  { hex: '#9b59b6', name: 'Morado' },
  { hex: '#1abc9c', name: 'Turquesa' },
  { hex: '#e67e22', name: 'Calabaza' },
  { hex: '#1f2937', name: 'Negro' },
  { hex: '#9ca3af', name: 'Gris plata' },
  { hex: '#ec4899', name: 'Rosa' },
  { hex: '#ca8a04', name: 'Dorado' },
]
export const COLORS = NAMED_COLORS.map(c => c.hex)

export const WALLET_TYPE_META: Record<string, { icon: typeof Shield; label: string }> = {
  hardware:  { icon: Shield,    label: 'Hardware' },
  software:  { icon: Smartphone,label: 'Software' },
  exchange:  { icon: Building2, label: 'Exchange' },
  bank:      { icon: Landmark,  label: 'Banco / Fiat' },
  custodial: { icon: Building2, label: 'Custodial' },
}

export function truncateAddress(addr: string) {
  if (addr.length <= 16) return addr
  return `${addr.slice(0, 8)}…${addr.slice(-6)}`
}

export const SYNC_BADGE: Record<'ok' | 'discrepancy' | 'error' | 'pending', { label: string; className: string }> = {
  ok:          { label: 'Verificado', className: 'bg-positive/15 text-positive-ink' },
  discrepancy: { label: 'Revisar',    className: 'bg-warning/15 text-warning-ink' },
  error:       { label: 'Sin conexión', className: 'bg-negative/15 text-negative-ink' },
  pending:     { label: 'Pendiente',  className: 'bg-overlay/30 text-fg-subtle' },
}

export function getAddressPlaceholder(network: Network | undefined): string {
  if (!network) return 'Pega tu dirección pública...'
  const asset = network.native_asset.toUpperCase()
  const name  = network.name.toLowerCase()
  if (['ETH','BNB','MATIC','POL','CRO','AVAX','FTM','ETC'].includes(asset) ||
      name.includes('arbitrum') || name.includes('optimism') || name.includes('base'))
    return '0x71C7656EC7ab88b098defB751B7401B5f6d8976F'
  if (asset === 'BTC') return 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh'
  if (asset === 'XRP') return 'rN7n34b4RM8FAFGbFZapWrdMJB1qVHbXLe'
  if (asset === 'SOL') return '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
  if (asset === 'ADA') return 'addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer...'
  if (asset === 'DOT' || asset === 'KSM') return '1FRMM8PEiWXYax7rpS6X4XZX1aAAxSWx1CrKTyrVYhV24fg'
  if (asset === 'ATOM') return 'cosmos1yw6g44c4pqd2rxgrcqekxg9k8f4fd8xpab7ase'
  if (asset === 'XLM') return 'GAHJJJKMOKYE4RVPZEWZTKH5FVI4PA3VL7GK2LFNUBSGBV5UOIQJOHNHKN'
  return 'Pega tu dirección pública...'
}

// Compartido por AddAddressForm y AddWalletForm — antes declarado por
// duplicado e idéntico en ambos.
export const inputClass = fieldClasses()

type EstadoSync = 'ok' | 'discrepancy' | 'error' | 'pending'

/**
 * Etiqueta del estado de una dirección (#336): en un error, el motivo concreto
 * («Falta API key», «Falta contrato», «No verificable») en vez de un genérico.
 */
export function etiquetaEstado(status: EstadoSync, detalles: readonly { diagnostico?: { tipo: string } }[]): { label: string; className: string } {
  if (status !== 'error') return SYNC_BADGE[status]
  const tipos = new Set(detalles.map(d => d.diagnostico?.tipo))
  if (tipos.has('api_key')) return { label: 'Falta API key', className: 'bg-warning/15 text-warning-ink' }
  if (tipos.has('contrato')) return { label: 'Falta contrato', className: 'bg-warning/15 text-warning-ink' }
  if (tipos.has('red')) return SYNC_BADGE.error
  if (tipos.has('sin_proveedor')) return { label: 'No verificable', className: 'bg-overlay/30 text-fg-subtle' }
  return SYNC_BADGE.error
}

/** ¿Hay direcciones aún sin verificar? Mientras, la lista se refresca sola (#336). */
export function hayPendientes(wallets: readonly { addresses?: readonly { address: string | null; sync_status: EstadoSync }[] }[]): boolean {
  return wallets.some(w => (w.addresses ?? []).some(a => a.address && a.sync_status === 'pending'))
}

/** Tipos de wallet que se pueden elegir al crearla o editarla (#448). */
export const WALLET_TYPE_OPTIONS = [
  { value: 'hardware', label: 'Hardware wallet' },
  { value: 'software', label: 'Software wallet' },
  { value: 'exchange', label: 'Exchange' },
  { value: 'bank', label: 'Banco / Fiat' },
] as const

/** Por qué no se puede borrar una wallet con operaciones (#711); el mismo texto que responde la API. */
export function motivoNoBorrable(operations: number): string {
  return operations === 1
    ? 'Tiene 1 operación: reasígnala o bórrala antes'
    : `Tiene ${formatNumber(operations, 0)} operaciones: reasígnalas o bórralas antes`
}
