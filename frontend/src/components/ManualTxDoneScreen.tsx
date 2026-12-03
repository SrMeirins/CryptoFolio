import { X, CheckCircle } from 'lucide-react'
import { type FifoRunResult } from '../api/portfolio'
import { formatEur } from '../utils/format'
import { iconButtonClasses } from './ui'
import { textoPerdida } from './manualTxData'

export function ManualTxDoneScreen({
  fifoStats, isEditMode, onClose, onAddAnother,
}: { fifoStats: FifoRunResult | null; isEditMode: boolean; onClose: () => void; onAddAnother?: () => void }) {
  return (
    <>
      <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
        <h2 className="font-semibold text-lg">{isEditMode ? 'Operación actualizada' : 'Operación guardada'}</h2>
        <button type="button" onClick={onClose} aria-label="Cerrar" className={iconButtonClasses('sm')}>
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 p-6 flex flex-col items-center justify-center gap-4 text-center">
        <div className="w-12 h-12 rounded-full bg-positive/10 border border-positive/30 flex items-center justify-center">
          <CheckCircle size={22} className="text-positive" />
        </div>
        <div>
          <p className="text-lg font-medium text-fg mb-1">Guardada correctamente</p>
          <p className="text-base text-fg-muted">El motor FIFO ha recalculado todos los lotes</p>
        </div>

        {fifoStats && (
          <div className="grid grid-cols-2 gap-3 w-full max-w-xs mt-2">
            <div className="bg-background-tertiary rounded-xl p-3 text-center">
              <p className="text-2xl font-bold text-fg mono">{fifoStats.lotsCreated}</p>
              <p className="text-sm text-fg-muted mt-0.5">Lotes creados</p>
            </div>
            <div className="bg-background-tertiary rounded-xl p-3 text-center">
              <p className="text-2xl font-bold text-fg mono">{fifoStats.lotsConsumed}</p>
              <p className="text-sm text-fg-muted mt-0.5">Lotes consumidos</p>
            </div>
            {(fifoStats.totalGainEur > 0 || fifoStats.totalLossEur !== 0) && (
              <>
                <div className="bg-positive/5 border border-positive/20 rounded-xl p-3 text-center">
                  <p className="text-xl font-bold text-positive-ink mono">+{formatEur(fifoStats.totalGainEur)}</p>
                  <p className="text-sm text-fg-muted mt-0.5">Ganancias</p>
                </div>
                <div className="bg-negative/5 border border-negative/20 rounded-xl p-3 text-center">
                  <p className="text-xl font-bold text-negative-ink mono">{textoPerdida(fifoStats.totalLossEur, formatEur)}</p>
                  <p className="text-sm text-fg-muted mt-0.5">Pérdidas</p>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between px-6 py-4 border-t border-border shrink-0">
        {onAddAnother ? (
          <button
            type="button"
            onClick={onAddAnother}
            className="text-base text-brand-ink hover:underline rounded-lg px-1 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand"
          >
            Añadir otra operación
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={onClose}
          className="px-5 py-2 bg-background-tertiary hover:bg-border rounded-lg text-sm font-medium transition-colors"
        >
          Cerrar
        </button>
      </div>
    </>
  )
}
