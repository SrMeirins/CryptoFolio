import { useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, PenLine, Trash2, X } from 'lucide-react'
import type { Transaction } from '../../../api/portfolio'
import { Drawer } from '../../../components/ui/Drawer'
import { Hint, Skeleton, SkeletonGroup, iconButtonClasses, QueryError } from '../../../components/ui'
import { opMetaOf } from '../../../constants/operations'
import { formatAmount, type Currency } from '../../../utils/format'
import { ESPERA_BORRADO, fmtDate } from '../helpers'
import { useRecalculo } from '../../../hooks/useRecalculo'
import { isTypingTarget } from '../../../utils/fiscalHeader'
import { DeleteConfirm } from '../DeleteConfirm'
import { DetailBody } from './DetailBody'
import { detailQuery } from './detailQuery'
import { OpIcon } from './OpIcon'

// Panel lateral de detalle de una transacción (#373): cabecera con
// Anterior/Siguiente, editar, borrar y cerrar; el contenido va en DetailBody.
// Cambiar de transacción no remonta el Drawer: el foco sigue en su sitio.

export function TransactionDetailPanel({ id, currency, onClose, onOpen, prev, next, onEdit, onDelete, isDeleting, walletName, onRestore, restoring }: {
  id: string
  currency: Currency
  onClose: () => void
  /** Abre otra transacción en el mismo panel (operaciones relacionadas). */
  onOpen: (id: string) => void
  prev: (() => void) | null
  next: (() => void) | null
  onEdit: (tx: Transaction) => void
  onDelete: (id: string) => void
  isDeleting: boolean
  walletName: (id: string) => string | undefined
  onRestore: (id: string) => void
  restoring: boolean
}) {
  const titleId = useId()
  // Con un recálculo en curso no se puede borrar (#713).
  const { enCurso: recalculando } = useRecalculo()
  const closeRef = useRef<HTMLButtonElement>(null)
  // Confirmación de borrado ligada a la transacción: al navegar a otra se descarta.
  const [confirmFor, setConfirmFor] = useState<string | null>(null)
  const confirmDelete = confirmFor === id
  const detailQ = useQuery(detailQuery(id))
  const { data, isLoading, error } = detailQ
  const tx = data?.transaction

  const meta = tx ? opMetaOf(tx) : undefined
  const when = tx ? fmtDate(tx.timestamp) : null

  return (
    <Drawer onClose={onClose} labelledBy={titleId} initialFocusRef={closeRef} size="lg">
      {/* Flechas izquierda/derecha: transacción anterior/siguiente (#382), salvo al escribir. */}
      <div className="contents" onKeyDown={e => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || isTypingTarget(e.target as Element)) return
        const go = e.key === 'ArrowLeft' ? prev : e.key === 'ArrowRight' ? next : null
        if (!go) return
        e.preventDefault()
        go()
      }}>
      <header className="flex items-center gap-2.5 px-5 py-3.5 border-b border-border">
        {tx && <OpIcon tx={tx} />}
        <div className="flex-1 min-w-0">
          <h2 id={titleId} className="text-base font-semibold text-fg break-words">
            {tx ? `${meta?.label ?? tx.operation_type} de ${formatAmount(tx.amount, 8)} ${tx.asset}` : 'Detalle de la transacción'}
          </h2>
          {when && <p className="text-[13px] text-fg-subtle">{when.date} · {when.time}</p>}
        </div>
        <button type="button" onClick={prev ?? undefined} disabled={!prev} aria-label="Transacción anterior" aria-keyshortcuts="ArrowLeft" className={iconButtonClasses('md')}><ChevronLeft size={15} aria-hidden="true" /></button>
        <button type="button" onClick={next ?? undefined} disabled={!next} aria-label="Transacción siguiente" aria-keyshortcuts="ArrowRight" className={iconButtonClasses('md')}><ChevronRight size={15} aria-hidden="true" /></button>
        {tx && <button type="button" onClick={() => onEdit(tx)} aria-label="Editar transacción" className={iconButtonClasses('md', false, '', 'brand')}><PenLine size={14} aria-hidden="true" /></button>}
        {tx?.manually_added && !confirmDelete && (
          <Hint label={recalculando ? ESPERA_BORRADO : 'Eliminar transacción'}>
            <button type="button" onClick={() => setConfirmFor(id)} disabled={recalculando} aria-label="Eliminar transacción" className={iconButtonClasses('md', false, '', 'danger')}><Trash2 size={14} aria-hidden="true" /></button>
          </Hint>
        )}
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Cerrar el detalle" className={iconButtonClasses('md')}><X size={15} aria-hidden="true" /></button>
      </header>
      {tx?.manually_added && confirmDelete && (
        <div className="px-5 pb-3"><DeleteConfirm onConfirm={() => onDelete(tx.id)} onCancel={() => setConfirmFor(null)} isDeleting={isDeleting} recalculando={recalculando} /></div>
      )}

      <div className="flex-1 overflow-y-auto">
        {isLoading && (
          <SkeletonGroup label="Cargando el detalle" className="px-5 py-4 space-y-3">
            <Skeleton className="h-5 w-1/2" />
            {[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-12 w-full" />)}
          </SkeletonGroup>
        )}
        {error && <QueryError what="el detalle" error={error} onRetry={() => void detailQ.refetch()} />}
        {data && <DetailBody data={data} currency={currency} onOpen={onOpen} walletName={walletName} onRestore={onRestore} restoring={restoring} />}
      </div>
      </div>
    </Drawer>
  )
}
