import { usePreferenciaVistaHistorial, type PreferenciaVista } from './usePreferenciaVistaHistorial'
import {
  HISTORIAL_COLUMNAS_KEY, columnasHistorial, serializarColumnasHistorial, type ColumnaHistorial,
} from '../utils/historialColumnas'

const PREFERENCIA: PreferenciaVista<ColumnaHistorial[]> = {
  clave: HISTORIAL_COLUMNAS_KEY,
  leer: columnasHistorial,
  serializar: serializarColumnasHistorial,
  errorGuardado: 'No se pudieron guardar las columnas de la tabla',
}

/** Columnas visibles de la tabla del Historial (#554), guardadas en app_config. */
export function useHistorialColumnas(): { columnas: ColumnaHistorial[]; cambiar: (v: ColumnaHistorial[]) => Promise<void> } {
  const { valor, cambiar } = usePreferenciaVistaHistorial(PREFERENCIA)
  return { columnas: valor, cambiar }
}
