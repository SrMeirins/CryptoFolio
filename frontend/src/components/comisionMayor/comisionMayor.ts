import type { ComisionMayor } from '../../api/portfolio'
import { formatEur } from '../../utils/format'
import { formatFiscalDate } from '../../utils/fiscalTable'

// Comisión mayor que lo cobrado (#704): textos comunes del frontend. El backend
// manda los suyos ya redactados (resumen de importación, vista previa y guardado);
// aquí se redactan los que se construyen con los datos (resumen en vivo y recálculo).

/** Explicación común a todas las operaciones de la lista. */
export const EXPLICACION_COMISION_MAYOR = 'Comisión mayor que lo cobrado: esas operaciones quedan sin valor de transmisión y el exceso aumenta su pérdida.'

/** Aviso de una operación: activo, fecha, exceso y qué significa. */
/** Activo valorado sin precio de mercado (#706): el mismo texto que da el backend. */
export function textoSinPrecio(o: { asset: string; fecha: string }): string {
  return `${o.asset}, ${formatFiscalDate(o.fecha)}: no hay precio de mercado y se ha valorado a 0 €. Vuelve a calcular cuando haya conexión o indica el precio en la operación.`
}

export function textoComisionMayor(c: ComisionMayor): string {
  return `${c.asset}, ${formatFiscalDate(c.fecha)}: la comisión supera lo cobrado en ${formatEur(c.excesoEur)}. La operación queda sin valor de transmisión y ese exceso aumenta su pérdida.`
}
