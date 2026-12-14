import { Trash2 } from 'lucide-react'
import { Hint, iconButtonClasses } from '../../../components/ui'
import { motivoNoBorrable } from './helpers'

/**
 * Botón de eliminar una wallet (#711). Con operaciones va con aria-disabled y no
 * disabled: sigue enfocable y al pulsarlo explica por qué no se puede borrar.
 */
export function DeleteWalletButton({ name, operations, onDelete, onBlocked }: {
  name: string
  operations: number
  onDelete: () => void
  onBlocked: (motivo: string) => void
}) {
  const motivo = operations > 0 ? motivoNoBorrable(operations) : null
  return (
    <Hint label={motivo ?? `Eliminar ${name}`}>
      <button type="button" onClick={() => (motivo ? onBlocked(motivo) : onDelete())} aria-label={`Eliminar ${name}`}
        aria-disabled={motivo ? true : undefined}
        className={iconButtonClasses('md', false, 'aria-disabled:opacity-30 aria-disabled:cursor-not-allowed', 'danger')}>
        <Trash2 size={13} aria-hidden="true" />
      </button>
    </Hint>
  )
}
