import { useEffect, useRef, useState } from 'react'
import { useRecalculo } from '../../hooks/useRecalculo'
import { AvisoRecalculo } from './RecalculoViews'
import { anuncioRecalculo } from './textoAvance'
import { useRecalcular } from './useRecalcular'

export function RecalculoBanner() {
  const { estado } = useRecalculo()
  const { recalcular, recalculando } = useRecalcular()
  const zona = useRef<HTMLDivElement>(null)
  const boton = useRef<HTMLButtonElement>(null)
  const conFoco = useRef(false)
  const [huboPendiente, setHuboPendiente] = useState(false)
  if (estado && estado.estado !== 'ok' && !huboPendiente) setHuboPendiente(true)

  // Al reintentar, el botón desaparece cuando cambia el estado: el foco pasa al aviso.
  useEffect(() => {
    if (conFoco.current && estado && estado.estado !== 'fallido') {
      conFoco.current = false
      zona.current?.focus()
    }
  }, [estado])

  function alPulsar() {
    conFoco.current = document.activeElement === boton.current
    void recalcular()
  }

  // La región anunciada está siempre montada: solo cambia su texto. Sin
  // role="status" para no sumar un estado más a todas las páginas.
  return (
    <div ref={zona} tabIndex={-1} className="shrink-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
      <p className="sr-only" aria-live="polite" aria-atomic="true" data-anuncio="recalculo">{anuncioRecalculo(estado, huboPendiente)}</p>
      {estado && estado.estado !== 'ok' && (
        <AvisoRecalculo estado={estado} recalculando={recalculando} botonRef={boton} onRecalcular={alPulsar} />
      )}
    </div>
  )
}
