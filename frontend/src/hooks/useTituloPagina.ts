import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'

// Título de la pestaña por pantalla y foco al h1 al navegar (#748, WCAG 2.4.2 y
// 4.1.3): sin esto el título era siempre «CryptoFolio» y el lector de pantalla
// no anunciaba la pantalla nueva, porque el foco se quedaba en el menú.

const MARCA = 'CryptoFolio'

const TITULOS: Record<string, string> = {
  '/': 'Dashboard',
  '/portfolio': 'Portfolio',
  '/fiscal': 'Fiscal',
  '/import': 'Importar',
  '/history': 'Historial',
  '/settings': 'Ajustes',
  '/__componentes': 'Componentes comunes',
}

/** Título del documento de una ruta: «<Pantalla> · CryptoFolio». */
export function tituloDeRuta(pathname: string): string {
  const ruta = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return `${TITULOS[ruta] ?? 'Página no encontrada'} · ${MARCA}`
}

/** Pone el título por ruta y, al cambiar de ruta (no al cargar), lleva el foco al h1 de la pantalla (o a main). */
export function useTituloPagina(): void {
  const { pathname } = useLocation()
  const anterior = useRef(pathname)

  // Efecto de layout para que el título ya esté puesto cuando los efectos de página lo lean.
  useLayoutEffect(() => {
    document.title = tituloDeRuta(pathname)
  }, [pathname])

  useEffect(() => {
    if (anterior.current === pathname) return
    anterior.current = pathname
    const main = document.getElementById('contenido')
    const destino = main?.querySelector<HTMLElement>('h1') ?? main
    destino?.focus({ preventScroll: true })
  }, [pathname])
}
