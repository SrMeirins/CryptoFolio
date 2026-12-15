import { useQueryClient } from '@tanstack/react-query'
import { useRecalculo } from '../../hooks/useRecalculo'
import { useRunFifoStream } from '../../hooks/useRunFifoStream'
import { AvisoRecalculo } from './RecalculoViews'

export function RecalculoBanner() {
  const { estado } = useRecalculo()
  const queryClient = useQueryClient()
  const { run } = useRunFifoStream()
  if (!estado || estado.estado === 'ok') return null

  function recalcular() {
    void run()
    // Ya está en marcha en el servidor: que el aviso pase a «en curso» sin esperar al sondeo.
    window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['fifo-estado'] }), 300)
  }
  return <AvisoRecalculo estado={estado} onRecalcular={recalcular} />
}
