import { memo, type ComponentType } from 'react'
import { usePrivacyStore } from '../store/privacyStore'

/**
 * `React.memo` para componentes que formatean importes (#740). Los formatos
 * leen el modo privacidad (#254) de un estado de módulo, no de las props: sin
 * suscribirse, un componente memoizado seguiría enseñando los importes al
 * activarlo. El envoltorio se suscribe y, al cambiar, vuelve a pintar el
 * componente; con el resto de las props iguales, un tick de precios no lo toca.
 */
export function memoPrivacidad<P extends object>(
  Componente: ComponentType<P>,
  sonIguales?: (anterior: Readonly<P>, siguiente: Readonly<P>) => boolean,
): ComponentType<P> {
  function ConPrivacidad(props: P) {
    usePrivacyStore(s => s.hidden)
    return <Componente {...props} />
  }
  ConPrivacidad.displayName = `memoPrivacidad(${Componente.displayName ?? Componente.name})`
  return memo(ConPrivacidad, sonIguales) as unknown as ComponentType<P>
}

/** Igualdad estructural de datos planos (objetos, arrays y primitivos); las funciones, por identidad. */
export function igualesEstructural(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const ka = Object.keys(a)
  if (ka.length !== Object.keys(b).length) return false
  return ka.every(k => k in b && igualesEstructural((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
}
