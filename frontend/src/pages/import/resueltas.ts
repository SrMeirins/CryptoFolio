import { buildTxData } from '../../components/manualTxData'
import type { WizardResult } from './types'

/**
 * Lo catalogado en el asistente de la revisión (#829), en el formato que espera
 * `POST /api/imports/confirm`: por tipo, los datos de una operación manual
 * (los mismos que `POST /api/transactions/manual`) y si vale para todas las filas.
 * Ignorar un tipo envía solo la marca `IGNORED`.
 */
export function resueltasParaEnviar(resueltas: Record<string, WizardResult>): Record<string, { applyToAll: boolean; data: Record<string, unknown> }> {
  const out: Record<string, { applyToAll: boolean; data: Record<string, unknown> }> = {}
  for (const [etiqueta, r] of Object.entries(resueltas)) {
    if (!r.operationTypeId) continue
    out[etiqueta] = r.operationTypeId === 'IGNORED'
      ? { applyToAll: true, data: { operationType: 'IGNORED' } }
      : { applyToAll: !!r.applyToAll, data: buildTxData(r) }
  }
  return out
}
