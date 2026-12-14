import { useState } from 'react'
import { RefreshCw, ChevronUp, ChevronDown } from 'lucide-react'
import { useRunFifo } from '../../hooks/useRunFifo'
import { cardClasses, Button } from '../../components/ui'
import { AjustesImportacion } from './AjustesImportacion'
import { ListaComisionesMayores } from '../../components/comisionMayor/ListaComisionesMayores'

export function AdvancedSection() {
  const [open, setOpen] = useState(false)
  const { running, result, comisionesMayores, run } = useRunFifo()

  return (
    <div className={cardClasses('none')}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="w-full flex items-center justify-between px-5 py-4 hover:bg-background-tertiary/50 transition-colors"
      >
        <span className="text-sm text-fg-muted font-medium">Más opciones</span>
        {open ? <ChevronUp size={16} className="text-fg-muted" aria-hidden="true" /> : <ChevronDown size={16} className="text-fg-muted" aria-hidden="true" />}
      </button>

      {open && (
        <div className="border-t border-border px-5 py-4 space-y-3">
          <AjustesImportacion idPrefix="import-mas-opciones" />
          <p className="text-sm text-fg-muted border-b border-border/50 pb-3">
            Al terminar una importación puedes descargar su registro, sin importes, direcciones ni nombres de archivo, desde «Ver detalles técnicos».
          </p>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium">Recalcular ganancias y pérdidas</p>
              <p className="text-sm text-fg-muted mt-0.5">
                Vuelve a calcular el coste de cada venta (método FIFO). Normalmente no hace falta: se recalcula solo al importar o deshacer.
              </p>
            </div>
            <Button variant="ghost" onClick={run} loading={running} icon={<RefreshCw size={13} aria-hidden="true" />}
              className="px-4 py-2 bg-background-tertiary hover:bg-border text-sm text-fg hover:text-fg">
              {running ? 'Recalculando…' : 'Recalcular'}
            </Button>
          </div>
          {result && (
            <p className={`text-sm ${result.startsWith('Error') ? 'text-negative' : 'text-positive'}`}>{result}</p>
          )}
          <ListaComisionesMayores comisiones={comisionesMayores} />
        </div>
      )}
    </div>
  )
}
