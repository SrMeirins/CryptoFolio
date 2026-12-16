import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useRecalculo } from '../../hooks/useRecalculo'
import { useRunFifoStream } from '../../hooks/useRunFifoStream'
import { useToast } from '../../hooks/useToast'
import { AvisoRecalculo } from './RecalculoViews'
import { anuncioRecalculo } from './textoAvance'

export function RecalculoBanner() {
  const { estado } = useRecalculo()
  const queryClient = useQueryClient()
  const toast = useToast()
  const { run, running } = useRunFifoStream()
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

  async function recalcular() {
    conFoco.current = document.activeElement === boton.current
    const fin = run()
    // Ya está en marcha en el servidor: que el aviso pase a «en curso» sin esperar al sondeo.
    window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['fifo-estado'] }), 300)
    if ((await fin).status === 'error') {
      toast.fail('No se pudo recalcular', new Error('Vuelve a intentarlo; si se repite, revisa los registros del servidor'))
    }
  }

  // La región anunciada está siempre montada: solo cambia su texto. Sin
  // role="status" para no sumar un estado más a todas las páginas.
  return (
    <div ref={zona} tabIndex={-1} className="shrink-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand">
      <p className="sr-only" aria-live="polite" aria-atomic="true" data-anuncio="recalculo">{anuncioRecalculo(estado, huboPendiente)}</p>
      {estado && estado.estado !== 'ok' && (
        <AvisoRecalculo estado={estado} recalculando={running} botonRef={boton} onRecalcular={() => void recalcular()} />
      )}
    </div>
  )
}
