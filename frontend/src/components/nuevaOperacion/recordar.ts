// Últimas elecciones de «Nueva operación» (#551): por tipo, las wallets de origen
// y destino y el activo de la comisión; por activo, la última comisión de red de
// un traspaso o una retirada (valor sugerido). Solo en este navegador; sin
// almacenamiento no se recuerda nada y el formulario empieza vacío.

const CLAVE = 'cryptofolio.nuevaOperacion.ultimas'

export interface Ultimas {
  porTipo: Record<string, { from_wallet?: string; to_wallet?: string; fee_asset?: string }>
  comisionRed: Record<string, number>
}

const vacio = (): Ultimas => ({ porTipo: {}, comisionRed: {} })
const ID = /^[\w-]{1,64}$/

function leer(): Ultimas {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CLAVE) ?? 'null')
    if (!v || typeof v !== 'object') return vacio()
    const o = v as Partial<Ultimas>
    return {
      porTipo: o.porTipo && typeof o.porTipo === 'object' ? o.porTipo : {},
      comisionRed: o.comisionRed && typeof o.comisionRed === 'object' ? o.comisionRed : {},
    }
  } catch { return vacio() }
}

function escribir(u: Ultimas): void {
  try { localStorage.setItem(CLAVE, JSON.stringify(u)) } catch { /* sin almacenamiento: no se recuerda */ }
}

const texto = (v: unknown): string | undefined => (typeof v === 'string' && ID.test(v) ? v : undefined)

/** Campos recordados para un tipo: solo los que el formulario pide y siguen siendo válidos (`walletsValidas`). */
export function camposRecordados(tipoId: string, pide: ReadonlySet<string>, walletsValidas: ReadonlySet<string>): Record<string, string> {
  const r = leer().porTipo[tipoId] ?? {}
  const out: Record<string, string> = {}
  for (const k of ['from_wallet', 'to_wallet'] as const) {
    const v = texto(r[k])
    if (v && pide.has(k) && walletsValidas.has(v)) out[k] = v
  }
  const fee = texto(r.fee_asset)
  if (fee && pide.has('fee_asset')) out.fee_asset = fee.toUpperCase()
  if (out.from_wallet && out.from_wallet === out.to_wallet) delete out.to_wallet
  return out
}

/** Guarda lo elegido al confirmar una operación nueva. */
export function recordar(tipoId: string, campos: Record<string, unknown>): void {
  const u = leer()
  const previo = u.porTipo[tipoId] ?? {}
  u.porTipo = { ...u.porTipo, [tipoId]: {
    from_wallet: texto(campos.from_wallet) ?? previo.from_wallet,
    to_wallet: texto(campos.to_wallet) ?? previo.to_wallet,
    fee_asset: texto(campos.fee_asset) ?? previo.fee_asset,
  } }
  const activo = texto(campos.asset)?.toUpperCase()
  const fee = typeof campos.fee_amount === 'number' ? campos.fee_amount : NaN
  if ((tipoId === 'TRANSFER' || tipoId === 'WITHDRAW') && activo && Number.isFinite(fee) && fee > 0) {
    u.comisionRed = { ...u.comisionRed, [activo]: fee }
  }
  escribir(u)
}

/** Última comisión de red usada con este activo, o null. */
export function comisionSugerida(activo: string): number | null {
  const v = leer().comisionRed[activo.toUpperCase()]
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
}
