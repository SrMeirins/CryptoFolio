import { useEffect, useRef } from 'react'
import { buttonClasses, Button } from '../../components/ui'
import { ESPERA_BORRADO } from './helpers'

/**
 * Confirmación en línea del borrado de una transacción manual (#351): botones
 * con texto, el foco pasa a «Cancelar» (la opción segura) y Esc cancela.
 * Quien la muestra devuelve el foco a su botón de origen al cancelar.
 * Con un recálculo en curso no se puede borrar (#713): lo dice y desactiva el botón.
 */
export function DeleteConfirm({ onConfirm, onCancel, isDeleting, recalculando = false }: {
  onConfirm: () => void
  onCancel: () => void
  isDeleting: boolean
  recalculando?: boolean
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { cancelRef.current?.focus() }, [])

  return (
    <div role="group" aria-label="Confirmar el borrado de la transacción" className="flex items-center gap-1"
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }}>
      <span className="text-xs text-fg-subtle">{recalculando && !isDeleting ? ESPERA_BORRADO : '¿Borrar?'}</span>
      <Button variant="danger" size="sm" onClick={onConfirm} loading={isDeleting} disabled={recalculando} className="px-2 py-0.5 text-xs">
        {isDeleting ? 'Borrando…' : 'Borrar la operación'}
      </Button>
      <button type="button" ref={cancelRef} onClick={onCancel} disabled={isDeleting}
        className={buttonClasses('ghost', 'sm', 'px-2 py-0.5 text-xs')}>
        Cancelar
      </button>
    </div>
  )
}
