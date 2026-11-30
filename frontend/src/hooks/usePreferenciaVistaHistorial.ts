import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { portfolioApi } from '../api/portfolio'
import { useToast } from './useToast'

/** Definición de una preferencia de vista del Historial guardada en app_config. */
export interface PreferenciaVista<T> {
  /** Clave en app_config. */
  clave: string
  /** Valor guardado ya validado con lista blanca; si falta o no es válido, el predeterminado. */
  leer: (config: Readonly<Record<string, string>> | undefined) => T
  /** Cadena a guardar. */
  serializar: (valor: T) => string
  /** Texto del aviso si el guardado falla. */
  errorGuardado: string
}

/**
 * Guarda la preferencia: el cambio se aplica al instante en la caché de la
 * configuración y se revierte (con aviso) si el guardado falla.
 */
export async function guardarPreferenciaVista<T>(
  queryClient: QueryClient,
  { clave, serializar, errorGuardado }: PreferenciaVista<T>,
  v: T,
  avisarError: (mensaje: string, e: unknown) => void,
): Promise<void> {
  const previous = queryClient.getQueryData<Record<string, string>>(['config'])
  const value = serializar(v)
  queryClient.setQueryData<Record<string, string>>(['config'], old => ({ ...(old ?? {}), [clave]: value }))
  try {
    await portfolioApi.setConfig(clave, value)
  } catch (e) {
    queryClient.setQueryData(['config'], previous)
    avisarError(errorGuardado, e)
  } finally {
    await queryClient.invalidateQueries({ queryKey: ['config'] })
  }
}

/**
 * Preferencia de vista del Historial (#660): lectura validada y guardado en
 * app_config, con consulta de fondo (#498): sin configuración se usa el valor
 * predeterminado y la página ya informa del fallo de la configuración.
 */
export function usePreferenciaVistaHistorial<T>(
  pref: PreferenciaVista<T>,
): { valor: T; cambiar: (v: T) => Promise<void> } {
  const { data: config } = useQuery({ queryKey: ['config'], queryFn: portfolioApi.getConfig })
  const queryClient = useQueryClient()
  const toast = useToast()

  return {
    valor: pref.leer(config),
    cambiar: v => guardarPreferenciaVista(queryClient, pref, v, toast.fail),
  }
}
