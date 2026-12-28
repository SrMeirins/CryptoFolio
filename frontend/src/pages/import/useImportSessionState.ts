import { useState, useEffect } from 'react'
import type { WizardResult } from './types'

const WITHDRAWAL_DEST_KEY = 'import_withdrawal_dest'
const DEPOSIT_COSTS_KEY   = 'import_deposit_costs'
const RESOLVED_OPS_KEY    = 'import_resolved_ops'

/**
 * Estado persistido en sessionStorage mientras dura el flujo de importación
 * (sobrevive a un refresco de página, pero no a cerrar la pestaña). Usado
 * para las asignaciones de wallet de retiro y el coste de adquisición de
 * depósitos externos, que el usuario puede tardar en revisar.
 */
export function leerSesion<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch { return fallback }
}

function useImportSessionState<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(() => leerSesion(key, fallback))

  useEffect(() => {
    try { sessionStorage.setItem(key, JSON.stringify(value)) } catch { /* ignorar */ }
  }, [key, value])

  return [value, setValue] as const
}

export function useWithdrawalDestinations() {
  return useImportSessionState<Record<string, string>>(WITHDRAWAL_DEST_KEY, {})
}

export function useDepositCosts() {
  return useImportSessionState<Record<string, number | null>>(DEPOSIT_COSTS_KEY, {})
}

/** Lo catalogado o ignorado en la revisión (#725): sobrevive a recargar y a salir y volver. */
export function useResolvedOps() {
  return useImportSessionState<Record<string, WizardResult>>(RESOLVED_OPS_KEY, {})
}

export const RESOLVED_OPS_SESSION_KEY = RESOLVED_OPS_KEY

export function clearImportSessionStorage() {
  try {
    sessionStorage.removeItem(WITHDRAWAL_DEST_KEY)
    sessionStorage.removeItem(DEPOSIT_COSTS_KEY)
    sessionStorage.removeItem(RESOLVED_OPS_KEY)
  } catch { /* ignorar */ }
}
