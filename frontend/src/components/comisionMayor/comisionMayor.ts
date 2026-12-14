import type { ComisionMayor } from '../../api/portfolio'
import { formatEur } from '../../utils/format'
import { formatFiscalDate } from '../../utils/fiscalTable'

// Comisión mayor que lo cobrado (#704): textos comunes del frontend. El backend
// manda los suyos ya redactados (resumen de importación, vista previa y guardado);
// aquí se redactan los que se construyen con los datos (resumen en vivo y recálculo).

/** Explicación común a todas las operaciones de la lista. */
export const EXPLICACION_COMISION_MAYOR = 'Comisión mayor que lo cobrado: esas operaciones quedan sin valor de transmisión y el exceso aumenta su pérdida.'

/** Aviso de una operación: activo, fecha, exceso y qué significa. */
export function textoComisionMayor(c: ComisionMayor): string {
  return `${c.asset}, ${formatFiscalDate(c.fecha)}: la comisión supera lo cobrado en ${formatEur(c.excesoEur)}. La operación queda sin valor de transmisión y ese exceso aumenta su pérdida.`
}
