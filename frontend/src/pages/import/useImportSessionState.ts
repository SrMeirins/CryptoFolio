import { useState, useEffect } from 'react'
import type { WizardResult } from './types'

const WITHDRAWAL_DEST_KEY = 'import_withdrawal_dest'
const DEPOSIT_COSTS_KEY   = 'import_deposit_costs'
const RESOLVED_OPS_KEY    = 'import_resolved_ops'
// Firma de la selección: si se vuelven a subir los mismos archivos, se conserva lo asignado (#318, #326).
export const FIRMA_KEY    = 'import_file_signature'

/**
 * Estado persistido en sessionStorage mientras dura el flujo de importación
 * (sobrevive a un refresco de página, pero no a cerrar la pestaña). Usado
 * para las asignaciones de wallet de retiro y el coste de adquisición de
 * depósitos externos, que el usuario puede tardar en revisar.
 */
const esObjetoPlano = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Se queda con las entradas válidas de un objeto plano; cualquier otra cosa da {}. */
function filtrarEntradas<T>(v: unknown, valida: (x: unknown) => boolean): Record<string, T> {
  if (!esObjetoPlano(v)) return {}
  const out: Record<string, T> = {}
  for (const [k, x] of Object.entries(v)) if (valida(x)) out[k] = x as T
  return out
}

export const soloDestinos = (v: unknown) => filtrarEntradas<string>(v, x => typeof x === 'string')
export const soloCostes = (v: unknown) => filtrarEntradas<number | null>(v, x => x === null || typeof x === 'number')
export const soloResueltas = (v: unknown) =>
  filtrarEntradas<WizardResult>(v, x => esObjetoPlano(x) && typeof x.operationTypeId === 'string' && esObjetoPlano(x.fields))

/** Lee y valida lo guardado: un valor ajeno o corrupto (null, array, primitivo) no rompe la página (#725). */
export function leerSesion<T>(key: string, saneo: (v: unknown) => T): T {
  try {
    const raw = sessionStorage.getItem(key)
    return saneo(raw ? JSON.parse(raw) : null)
  } catch { return saneo(null) }
}

function useImportSessionState<T extends Record<string, unknown>>(key: string, saneo: (v: unknown) => T) {
  const [value, setValue] = useState<T>(() => leerSesion(key, saneo))

  useEffect(() => {
    // Vacío: sin clave, no una con «{}».
    try {
      if (Object.keys(value).length === 0) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, JSON.stringify(value))
    } catch { /* ignorar */ }
  }, [key, value])

  return [value, setValue] as const
}

export function useWithdrawalDestinations() {
  return useImportSessionState<Record<string, string>>(WITHDRAWAL_DEST_KEY, soloDestinos)
}

export function useDepositCosts() {
  return useImportSessionState<Record<string, number | null>>(DEPOSIT_COSTS_KEY, soloCostes)
}

/** Lo catalogado o ignorado en la revisión (#725): sobrevive a recargar y a salir y volver. */
export function useResolvedOps() {
  return useImportSessionState<Record<string, WizardResult>>(RESOLVED_OPS_KEY, soloResueltas)
}

export const RESOLVED_OPS_SESSION_KEY = RESOLVED_OPS_KEY

export function clearImportSessionStorage() {
  try {
    sessionStorage.removeItem(WITHDRAWAL_DEST_KEY)
    sessionStorage.removeItem(DEPOSIT_COSTS_KEY)
    sessionStorage.removeItem(RESOLVED_OPS_KEY)
    sessionStorage.removeItem(FIRMA_KEY)
  } catch { /* ignorar */ }
}
