import { useCallback, useState } from 'react'

// Punto activo de un gráfico con el teclado (#749). Las flechas solas y +/-
// ya mueven el zoom, así que el recorrido punto a punto va con Alt:
// Alt+Izquierda y Alt+Derecha recorren los puntos, Alt+Inicio y Alt+Fin van
// al primero y al último. La primera pulsación parte del último punto.

export interface TeclaPunto {
  key: string
  altKey: boolean
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  preventDefault: () => void
}

export function usePuntoTeclado(total: number) {
  const [bruto, setBruto] = useState<number | null>(null)
  // Si la serie se acorta (otro rango), el índice se acota en vez de apuntar fuera.
  const indice = bruto === null || total === 0 ? null : Math.min(bruto, total - 1)

  /** Devuelve true si la tecla era de este recorrido (y la consume). */
  const onKeyDown = useCallback((e: TeclaPunto): boolean => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || total === 0) return false
    const ultimo = total - 1
    let siguiente: number
    if (e.key === 'ArrowLeft') siguiente = bruto === null ? ultimo : Math.max(0, Math.min(bruto, ultimo) - 1)
    else if (e.key === 'ArrowRight') siguiente = bruto === null ? ultimo : Math.min(ultimo, Math.min(bruto, ultimo) + 1)
    else if (e.key === 'Home') siguiente = 0
    else if (e.key === 'End') siguiente = ultimo
    else return false
    e.preventDefault()
    setBruto(siguiente)
    return true
  }, [bruto, total])

  const salir = useCallback(() => setBruto(null), [])
  return { indice, onKeyDown, salir }
}
