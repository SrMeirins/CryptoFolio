import type { Wallet } from '../../api/portfolio'
import { DESTINO_EXTERNO } from '../manualTxData'

const TIPO: Record<string, string> = { exchange: 'Exchange', cold: 'Frío', hot: 'Caliente', hardware: 'Hardware', software: 'Software', other: 'Otro' }

export interface OpcionWallet { id: string; nombre: string; tipo: string; color: string; saldo: number | null }

/**
 * Opciones del selector de wallet (#551): las wallets con el saldo del activo
 * elegido, sin la que ya es el origen (#676) y, si se pide, «Wallet externa» al
 * final. Con saldo, de mayor a menor saldo; las vacías, después y por nombre.
 */
export function opcionesWallet(
  wallets: readonly Wallet[], opts: { excluir?: string; externa?: boolean; saldo?: (walletId: string) => number | null },
): OpcionWallet[] {
  const lista = wallets.filter(w => w.id !== opts.excluir)
    .map(w => ({ id: w.id, nombre: w.name, tipo: TIPO[w.type] ?? w.type, color: w.color, saldo: opts.saldo ? opts.saldo(w.id) : null }))
  if (opts.saldo) lista.sort((a, b) => (b.saldo ?? 0) - (a.saldo ?? 0) || a.nombre.localeCompare(b.nombre, 'es'))
  if (opts.externa) lista.push({ id: DESTINO_EXTERNO, nombre: 'Wallet externa', tipo: 'Fuera de la app', color: '', saldo: null })
  return lista
}
