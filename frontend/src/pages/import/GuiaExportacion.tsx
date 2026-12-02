import { MapPin } from 'lucide-react'
import { SegmentedControl } from '../../components/ui'
import { EXCHANGE_HELP, type ExchangeGuia, type PasoGuia } from './guiaDatos'
import { IlustracionPaso } from './GuiaIlustraciones'

function Pasos({ pasos }: { pasos: PasoGuia[] }) {
  return (
    <ol className="space-y-2">
      {pasos.map((p, i) => (
        <li key={p.texto} className="flex items-center gap-3 text-xs text-fg-muted">
          <IlustracionPaso tipo={p.ilustracion} />
          <span><span className="font-medium text-fg">{i + 1}.</span> {p.texto}</span>
        </li>
      ))}
    </ol>
  )
}

// Guía ilustrada de exportación (#549), con un esquema propio por paso.
export function GuiaExportacion({ guia, onCambiar }: { guia: ExchangeGuia; onCambiar: (g: ExchangeGuia) => void }) {
  const help = EXCHANGE_HELP[guia]
  return (
    <div id="guia-exportar" className="px-4 pb-4 space-y-3 border-t border-border pt-3">
      <SegmentedControl label="Exchange de la guía" value={guia} onChange={onCambiar}
        options={[{ value: 'binance', label: 'Binance' }, { value: 'bitvavo', label: 'Bitvavo' }]} />
      <Pasos pasos={help.steps} />
      <p className="text-xs text-fg-subtle">{help.note}</p>
      {help.retiradas && (
        <div className="rounded-lg border border-border px-3 py-2.5 space-y-2">
          <p className="text-xs font-medium text-fg flex items-center gap-1.5"><MapPin size={12} className="text-brand" aria-hidden="true" /> Opcional: historial de retiradas</p>
          <p className="text-[11px] text-fg-subtle">Trae la dirección de cada retiro para reconocer tus wallets. Suéltalo junto al de transacciones.</p>
          <Pasos pasos={help.retiradas} />
        </div>
      )}
    </div>
  )
}
