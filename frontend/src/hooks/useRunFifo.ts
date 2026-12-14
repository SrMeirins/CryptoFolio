import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { portfolioApi, type ComisionMayor } from '../api/portfolio'
import { formatEur } from '../utils/format'

/**
 * Recalcula el motor FIFO. Antes esta acción estaba reimplementada por
 * separado en pages/settings/DatosSection.tsx (Ajustes → Datos) y
 * pages/import/AdvancedSection.tsx (Importar → Opciones avanzadas), cada
 * una invalidando un subconjunto DISTINTO e incompleto de queries:
 * DatosSection invalidaba fifo-lots+settings-stats (le faltaba
 * fiscal-summary) y AdvancedSection invalidaba fifo-lots+fiscal-summary
 * (le faltaba settings-stats, con fetch() crudo en vez de portfolioApi).
 */
export function useRunFifo() {
  const queryClient = useQueryClient()
  const [running, setRunning] = useState(false)
  const [result, setResult]   = useState<string | null>(null)
  // Comisión mayor que lo cobrado (#704): activo, fecha y exceso de cada operación.
  const [comisionesMayores, setComisionesMayores] = useState<ComisionMayor[]>([])

  async function run() {
    setRunning(true)
    setResult(null)
    setComisionesMayores([])
    try {
      const data = await portfolioApi.runFifo()
      setComisionesMayores(data.comisionesMayores ?? [])
      setResult(`${data.lotsCreated} lotes creados, ${data.lotsConsumed} consumos procesados (G/P neto ${formatEur(data.totalGainEur + data.totalLossEur)})`)
      queryClient.invalidateQueries({ queryKey: ['fifo-lots'] })
      queryClient.invalidateQueries({ queryKey: ['fiscal-summary'] })
      queryClient.invalidateQueries({ queryKey: ['settings-stats'] })
      // Desglose del resultado total e ingresos de Portfolio (#527).
      queryClient.invalidateQueries({ queryKey: ['realized-by-asset'] })
      queryClient.invalidateQueries({ queryKey: ['income-by-asset'] })
    } catch (e) {
      setResult(`Error: ${(e as Error).message}`)
    } finally {
      setRunning(false)
    }
  }

  return { running, result, comisionesMayores, run }
}
