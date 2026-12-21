import { useQueryClient } from '@tanstack/react-query'
import { useRunFifoStream } from '../../hooks/useRunFifoStream'
import { useToast } from '../../hooks/useToast'

/** «Recalcular las cifras» tras un recálculo fallido: el aviso global (#712) y la pantalla final de «Nueva operación» (#713). */
export function useRecalcular() {
  const queryClient = useQueryClient()
  const toast = useToast()
  const { run, running } = useRunFifoStream()

  async function recalcular() {
    const fin = run()
    // Ya está en marcha en el servidor: que el aviso pase a «en curso» sin esperar al sondeo.
    window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['fifo-estado'] }), 300)
    if ((await fin).status === 'error') {
      toast.fail('No se pudo recalcular', new Error('Vuelve a intentarlo; si se repite, revisa los registros del servidor'))
    }
  }
  return { recalcular, recalculando: running }
}
