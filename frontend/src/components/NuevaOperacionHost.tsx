import { useQueryClient } from '@tanstack/react-query'
import { ManualTxModal } from './ManualTxModal'
import { useNuevaOperacionStore } from '../store/nuevaOperacionStore'
import { invalidateTransactionQueries } from '../utils/queryInvalidation'

/** El diálogo «Nueva operación» (#551), montado una vez para toda la app. */
export function NuevaOperacionHost() {
  const open = useNuevaOperacionStore(s => s.open)
  const setOpen = useNuevaOperacionStore(s => s.setOpen)
  const queryClient = useQueryClient()
  if (!open) return null
  return (
    <ManualTxModal
      onClose={() => setOpen(false)}
      onSuccess={() => {
        invalidateTransactionQueries(queryClient)
        void queryClient.invalidateQueries({ queryKey: ['settings-stats'] })
      }}
    />
  )
}
