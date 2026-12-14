import { Link } from 'react-router-dom'
import type { ComisionMayor } from '../../api/portfolio'
import { formatEur, formatNumber } from '../../utils/format'
import { formatFiscalDate } from '../../utils/fiscalTable'
import { EXPLICACION_COMISION_MAYOR } from './comisionMayor'

/** Operaciones que se listan; el resto, en un recuento. */
export const MAX_COMISIONES = 10

/**
 * Operaciones de un recálculo con la comisión mayor que lo cobrado (#704): activo
 * (enlazado a Historial, como en el resumen de importación), fecha y exceso.
 */
export function ListaComisionesMayores({ comisiones }: { comisiones: readonly ComisionMayor[] }) {
  if (comisiones.length === 0) return null
  return (
    <div className="text-xs text-warning-ink space-y-1">
      <p>{EXPLICACION_COMISION_MAYOR}</p>
      <ul aria-label="Operaciones con la comisión mayor que lo cobrado" className="list-disc pl-5 space-y-0.5">
        {comisiones.slice(0, MAX_COMISIONES).map((c, i) => (
          <li key={i}>
            <Link to={`/history?buscar=${encodeURIComponent(c.asset)}`} className="text-brand-ink hover:underline">{c.asset}</Link>
            , {formatFiscalDate(c.fecha)}: {formatEur(c.excesoEur)} de exceso
          </li>
        ))}
      </ul>
      {comisiones.length > MAX_COMISIONES && <p>Y {formatNumber(comisiones.length - MAX_COMISIONES, 0)} más.</p>}
    </div>
  )
}
