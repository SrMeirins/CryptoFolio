import type { AssetMetadata } from '../../api/portfolio'
import { normalizar } from './tiposOperacion'

// Selector de activo de «Nueva operación» (#551): opciones y búsqueda en local
// sobre lo que ya conoce la app, sin consultas por tecla.

export interface SaldoWallet { asset: string; wallet_id: string; saldo: number }

export interface OpcionActivo { symbol: string; name: string; saldo?: number }

/** Símbolo que se puede consultar y guardar: letras y cifras, hasta 20 (como la API de precios). */
export function simboloValido(s: string): boolean {
  return /^[A-Z0-9]{1,20}$/.test(s)
}

/** Para un campo de entrada: activos conocidos por la app (Ajustes) y los de la cartera, sin repetir. */
export function opcionesConocidas(conocidos: readonly Pick<AssetMetadata, 'symbol' | 'name'>[], saldos: readonly SaldoWallet[]): OpcionActivo[] {
  const mapa = new Map<string, OpcionActivo>()
  for (const a of conocidos) mapa.set(a.symbol.toUpperCase(), { symbol: a.symbol.toUpperCase(), name: a.name ?? '' })
  for (const s of saldos) if (!mapa.has(s.asset.toUpperCase())) mapa.set(s.asset.toUpperCase(), { symbol: s.asset.toUpperCase(), name: '' })
  return [...mapa.values()].sort((a, b) => a.symbol.localeCompare(b.symbol))
}

/** Para un campo de salida: solo los activos con saldo en la wallet de origen, con su saldo. Sin wallet, vacío. */
export function opcionesConSaldo(
  conocidos: readonly Pick<AssetMetadata, 'symbol' | 'name'>[], saldos: readonly SaldoWallet[], walletId: string | null | undefined,
  devuelto?: { asset: string; walletId: string; cantidad: number } | null,
): OpcionActivo[] {
  if (!walletId) return []
  const nombres = new Map(conocidos.map(a => [a.symbol.toUpperCase(), a.name ?? '']))
  const saldo = new Map<string, number>()
  for (const s of saldos) if (s.wallet_id === walletId) saldo.set(s.asset.toUpperCase(), (saldo.get(s.asset.toUpperCase()) ?? 0) + s.saldo)
  // Al editar, lo que ya consumía la operación original vuelve al saldo.
  if (devuelto && devuelto.walletId === walletId && devuelto.cantidad > 0) {
    const a = devuelto.asset.toUpperCase()
    saldo.set(a, (saldo.get(a) ?? 0) + devuelto.cantidad)
  }
  return [...saldo.entries()].filter(([, v]) => v > 1e-9)
    .map(([symbol, v]) => ({ symbol, name: nombres.get(symbol) ?? '', saldo: v }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol))
}

/** Coincidencias por símbolo o nombre, sin tildes ni mayúsculas; primero las que empiezan por lo escrito. */
export function filtrarActivos(opciones: readonly OpcionActivo[], busqueda: string): OpcionActivo[] {
  const q = normalizar(busqueda)
  if (!q) return [...opciones]
  const rango = (o: OpcionActivo): number => {
    const s = normalizar(o.symbol), n = normalizar(o.name)
    if (s === q) return 0
    if (s.startsWith(q)) return 1
    if (n.startsWith(q)) return 2
    if (s.includes(q) || n.includes(q)) return 3
    return -1
  }
  return opciones.map(o => ({ o, r: rango(o) })).filter(x => x.r >= 0).sort((a, b) => a.r - b.r).map(x => x.o)
}

/** Hash de la transacción en la cadena: lo que acepta el servidor (#551). */
export function hashValido(h: string): boolean {
  return h === '' || (h.length <= 128 && /^[A-Za-z0-9._:+/=-]+$/.test(h))
}
