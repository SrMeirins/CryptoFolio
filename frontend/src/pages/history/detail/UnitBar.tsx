import { formatAmount } from '../../../utils/format'
import { FATE_FILL, FATE_LABEL } from './fate'
import { segmentShares, type UnitBarModel } from './unitBarModel'

// Barra de unidades (#556): un tramo por destino con su leyenda. La barra es
// una imagen con su descripción; la leyenda repite cada cifra en texto.

export function UnitBar({ model }: { model: UnitBarModel }) {
  const shares = segmentShares(model.segments.map(s => s.quantity))
  // Minúscula solo la inicial: los nombres de wallet se quedan como son.
  const description = model.segments.map(s => `${formatAmount(s.quantity, 8)} ${s.label.charAt(0).toLowerCase()}${s.label.slice(1)} (${FATE_LABEL[s.fate].toLowerCase()})`).join(', ')
  return (
    <div className="text-xs">
      <p className="text-fg-muted mb-1.5">{model.title}</p>
      <div role="img" aria-label={`${model.title}: ${description}`} className="flex h-3.5 gap-0.5 rounded-full overflow-hidden bg-overlay/5">
        {model.segments.map((s, i) => <span key={`${s.fate}-${s.label}`} className={`h-full min-w-1.5 ${FATE_FILL[s.fate]}`} style={{ flexGrow: shares[i], flexBasis: 0 }} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-fg-muted" aria-hidden="true">
        {model.segments.map(s => (
          <li key={`${s.fate}-${s.label}`} className="inline-flex items-center gap-1.5">
            <span className={`w-3 h-3 rounded-sm ${FATE_FILL[s.fate]}`} />
            {s.label}: <span className="mono font-semibold text-fg">{formatAmount(s.quantity, 8)} {model.asset}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
