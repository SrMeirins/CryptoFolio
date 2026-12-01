import { opMetaOf } from '../../../constants/operations'
import { fmtDate } from '../helpers'

// Enlace a otra operación del detalle (#373): abre su detalle en el mismo panel.

export function OpLink({ id, op, at, onOpen }: { id: string; op: string; at: string; onOpen: (id: string) => void }) {
  const { date, time } = fmtDate(at)
  return (
    <button type="button" onClick={() => onOpen(id)}
      className="inline-flex items-center min-h-6 text-left text-brand-ink hover:underline rounded focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
      {opMetaOf({ operation_type: op }).label} · {date} {time}
    </button>
  )
}
