import type { WizardResult } from './types'

interface Asignaciones {
  resolvedOps: Record<string, WizardResult>
  withdrawalDestinations: Record<string, string>
  depositCosts: Record<string, number | null>
}

/**
 * Si en la revisión (vista previa o asistente de catalogar) hay algo asignado que
 * se perdería al salir o al empezar de nuevo (#725): operaciones catalogadas o
 * ignoradas, destinos de retiradas o costes de depósitos.
 */
export function hayTrabajoEnRevision(stage: string, a: Asignaciones): boolean {
  if (stage !== 'preview' && stage !== 'catalog') return false
  return Object.keys(a.resolvedOps).length > 0
    || Object.keys(a.withdrawalDestinations).length > 0
    || Object.keys(a.depositCosts).length > 0
}
