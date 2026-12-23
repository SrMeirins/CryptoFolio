import { useId, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { portfolioApi } from '../../../api/portfolio'
import { Notice, buttonClasses } from '../../../components/ui'
import { useToast } from '../../../hooks/useToast'
import { useWalletsQuery } from '../../../hooks/useWallets'
import { invalidateTransactionQueries } from '../../../utils/queryInvalidation'
import { WithdrawalSelector } from '../../import/WithdrawalSelector'

// Retiro pendiente de destino (#724): el panel lo dice y deja asignar el destino
// sin salir del Historial, con el mismo selector que la revisión de retiros de
// la importación. Al guardar se recalcula el FIFO y el aviso de la campana se va.

export function AsignarDestino({ txId }: { txId: string }) {
  const wallets = useWalletsQuery()
  const coldWallets = useMemo(() => wallets.filter(w => w.type !== 'exchange' && w.name !== 'Wallets externas'), [wallets])
  const ayudaId = useId()
  const [destino, setDestino] = useState('')
  const [guardando, setGuardando] = useState(false)
  const queryClient = useQueryClient()
  const toast = useToast()

  const asignar = async () => {
    setGuardando(true)
    try {
      const r = await portfolioApi.asignarDestino(txId, destino)
      if (!r.success) { toast.error('No se pudo guardar', r.fifoError); return }
      invalidateTransactionQueries(queryClient)
      toast.success('Destino asignado')
    } catch (e) {
      toast.fail('No se pudo guardar', e)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Notice tipo="aviso" compact className="mx-5 mb-3">
      <p>
        <span className="font-semibold text-fg">Pendiente de destino.</span>{' '}
        Aún no has indicado a qué wallet fue este retiro. Hasta entonces el FIFO no traslada sus lotes ni lo trata como un traspaso entre tus wallets.
      </p>
      <div className="flex items-center gap-2 flex-wrap mt-2.5">
        <WithdrawalSelector value={destino} coldWallets={coldWallets} onChange={setDestino}
          label="Destino del retiro" placeholder="Elige un destino" />
        <button type="button" disabled={!destino || guardando} aria-describedby={ayudaId} onClick={() => void asignar()} className={buttonClasses('primary', 'sm')}>
          {guardando ? 'Guardando…' : 'Asignar destino'}
        </button>
      </div>
      <p id={ayudaId} className="text-[11px] text-fg-muted mt-1.5">Elige la wallet a la que fue y pulsa «Asignar destino».</p>
    </Notice>
  )
}
