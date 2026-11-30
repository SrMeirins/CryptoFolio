import { usePreferenciaVistaHistorial, type PreferenciaVista } from './usePreferenciaVistaHistorial'
import { HISTORIAL_DENSIDAD_KEY, densidadHistorial, type DensidadHistorial } from '../utils/historialDensidad'

const PREFERENCIA: PreferenciaVista<DensidadHistorial> = {
  clave: HISTORIAL_DENSIDAD_KEY,
  leer: densidadHistorial,
  serializar: v => v,
  errorGuardado: 'No se pudo guardar la densidad de la tabla',
}

/** Densidad de la tabla del Historial (#552), guardada en app_config. */
export function useHistorialDensidad(): { densidad: DensidadHistorial; cambiar: (v: DensidadHistorial) => Promise<void> } {
  const { valor, cambiar } = usePreferenciaVistaHistorial(PREFERENCIA)
  return { densidad: valor, cambiar }
}
