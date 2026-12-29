import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * Función con identidad fija que llama siempre a la última versión de `fn`
 * (#740): permite pasar manejadores a componentes memoizados sin que un
 * cambio de cierre los vuelva a pintar. Sin `fn`, devuelve undefined.
 *
 * El ref se actualiza en useLayoutEffect, no durante el render: la función
 * estable solo debe llamarse desde manejadores de eventos o efectos, nunca
 * mientras se pinta.
 */
export function useCallbackEstable<A extends unknown[], R>(fn: ((...args: A) => R) | undefined): ((...args: A) => R) | undefined {
  const ref = useRef(fn)
  useLayoutEffect(() => { ref.current = fn })
  const estable = useCallback((...args: A) => ref.current!(...args), [])
  return fn ? estable : undefined
}
