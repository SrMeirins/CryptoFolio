import { formatNumber } from '../../utils/format'

// Aviso de operaciones valoradas sin precio (#706): textos y límites, aparte
// del componente para que el refresco en caliente siga funcionando.

/** Operaciones que se listan; el resto, en un recuento. */
export const MAX_SIN_PRECIO = 50

/** «3 operaciones valoradas a 0 €», en singular con una. */
export function tituloSinPrecio(total: number): string {
  return total === 1
    ? '1 operación valorada a 0 € por falta de precio'
    : `${formatNumber(total, 0)} operaciones valoradas a 0 € por falta de precio`
}

/** «2 rendimientos sin precio» (#707): no se valoran a 0 €, solo no suman. */
export function tituloRendimientosSinPrecio(total: number): string {
  return total === 1 ? '1 rendimiento sin precio' : `${formatNumber(total, 0)} rendimientos sin precio`
}
