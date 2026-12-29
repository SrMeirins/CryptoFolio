import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import { portfolioApi } from '../api/portfolio'
import { usePrivacyStore } from '../store/privacyStore'
import { privacyOnStart, startPage } from '../utils/preferences'
import { marcarRedireccionInicial } from './useTituloPagina'

// Preferencias al abrir la app (#446): modo privacidad y página de inicio. Se
// aplican una sola vez por carga, en cuanto llega la configuración: navegar
// después al Dashboard desde el menú no redirige.
let applied = false

/**
 * Devuelve true mientras la ruta «/» aún puede redirigirse a la página de inicio
 * configurada (#748): el título y el foco esperan para no mostrar «Dashboard»
 * ni mover el foco en esa redirección.
 */
export function useStartupPreferences(): boolean {
  // consulta de fondo (#498): sin interfaz propia; si falla, se abre con las preferencias por defecto.
  const { data: config, isPending } = useQuery({ queryKey: ['config'], queryFn: portfolioApi.getConfig })
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const setHidden = usePrivacyStore(s => s.setHidden)

  useEffect(() => {
    if (applied || !config) return
    applied = true
    if (privacyOnStart(config)) setHidden(true)
    // Solo si se entra por la raíz: un enlace directo a otra página se respeta.
    const page = startPage(config)
    if (pathname === '/' && page !== '/') {
      marcarRedireccionInicial()
      navigate(page, { replace: true })
    }
  }, [config, pathname, navigate, setHidden])

  // Tras aplicarlas (applied) la ruta «/» ya no espera nada: el Dashboard abierto desde el menú.
  if (pathname !== '/' || applied) return false
  return isPending || startPage(config) !== '/'
}
