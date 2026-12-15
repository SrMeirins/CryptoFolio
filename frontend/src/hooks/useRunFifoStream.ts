import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { readProgressStream } from '../pages/import/importStream'
import type { ComisionMayor } from '../api/portfolio'

// Re-ejecutar el FIFO desde Datos con progreso (#454): lee el stream de
// POST /api/fifo/run/stream y guarda el avance y el resumen antes y después.

/** `sinPrecio`: operaciones valoradas a 0 € por falta de precio (#706). */
export interface FifoSummary { lots: number; openLots: number; consumptions: number; shortfalls: number; sinPrecio: number; netGainEur: number }

export type FifoStreamEvent =
  | { phase: 'precios' }
  | { phase: 'fifo'; done: number; total: number }
  | { phase: 'done'; before: FifoSummary; after: FifoSummary; diff: FifoSummary; errors: number; warnings: number; comisionesMayores?: ComisionMayor[] }
  | { phase: 'error'; message: string }

export type FifoRunState =
  | { status: 'idle' }
  | { status: 'running'; step: 'precios' | 'fifo'; done: number; total: number }
  | { status: 'done'; before: FifoSummary; after: FifoSummary; diff: FifoSummary; errors: number; warnings: number; comisionesMayores?: ComisionMayor[] }
  | { status: 'error'; message: string }

/** Siguiente estado a partir de un evento del stream (puro, para testearlo). */
export function nextFifoState(state: FifoRunState, e: FifoStreamEvent): FifoRunState {
  switch (e.phase) {
    case 'precios': return { status: 'running', step: 'precios', done: 0, total: 0 }
    case 'fifo': return { status: 'running', step: 'fifo', done: e.done, total: e.total }
    case 'done': return { status: 'done', before: e.before, after: e.after, diff: e.diff, errors: e.errors, warnings: e.warnings, comisionesMayores: e.comisionesMayores ?? [] }
    case 'error': return { status: 'error', message: e.message }
    default: return state
  }
}

export function useRunFifoStream() {
  const queryClient = useQueryClient()
  const [state, setState] = useState<FifoRunState>({ status: 'idle' })

  /** Recalcula y devuelve el estado final (terminado o error). */
  async function run(): Promise<FifoRunState> {
    let actual: FifoRunState = { status: 'running', step: 'precios', done: 0, total: 0 }
    const poner = (s: FifoRunState) => { actual = s; setState(s) }
    poner(actual)
    try {
      const res = await fetch('/api/fifo/run/stream', { method: 'POST' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const terminal = await readProgressStream<FifoStreamEvent>(res, e => poner(nextFifoState(actual, e)))
      if (!terminal) poner({ status: 'error', message: 'Se perdió la conexión antes de terminar.' })
    } catch {
      poner({ status: 'error', message: 'No se pudo recalcular el FIFO' })
    } finally {
      await queryClient.invalidateQueries({ queryKey: ['fifo-lots'] })
      await queryClient.invalidateQueries({ queryKey: ['fiscal-summary'] })
      await queryClient.invalidateQueries({ queryKey: ['settings-stats'] })
      // Desglose del resultado total e ingresos de Portfolio (#527).
      await queryClient.invalidateQueries({ queryKey: ['realized-by-asset'] })
      await queryClient.invalidateQueries({ queryKey: ['income-by-asset'] })
    }
    return actual
  }

  return { state, run, running: state.status === 'running' }
}
