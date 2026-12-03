import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import { fieldClasses } from '../ui'
import { useClickOutside } from '../../hooks/useClickOutside'
import { formatAmount } from '../../utils/format'
import { filtrarActivos, simboloValido, type OpcionActivo } from './activos'

/**
 * Selector de activo (#551): combobox accesible (patrón WAI-ARIA con lista) con
 * búsqueda en local por símbolo y nombre. No consulta nada al escribir: el valor
 * solo cambia al elegir una opción. «Otro activo» abre, en la misma lista, un
 * símbolo a mano que se valida al confirmar. En las salidas (`libre` falso) solo
 * se ofrecen las opciones dadas, con su saldo.
 */
export function AssetCombobox({ id, label, value, onChange, opciones, libre, vacio }: {
  id: string
  label: string
  value: string
  onChange: (symbol: string) => void
  opciones: readonly OpcionActivo[]
  /** Permite «Otro activo» (símbolo a mano). */
  libre: boolean
  /** Texto cuando no hay opciones (p. ej. falta elegir la wallet). */
  vacio?: string
}) {
  const listId = useId()
  const raiz = useRef<HTMLDivElement>(null)
  const entrada = useRef<HTMLInputElement>(null)
  const manual = useRef<HTMLInputElement>(null)
  // Al devolver el foco tras elegir no se vuelve a abrir la lista.
  const sinAbrir = useRef(false)
  const [abierto, setAbierto] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const [activa, setActiva] = useState(0)
  const [modoManual, setModoManual] = useState(false)
  const [simbolo, setSimbolo] = useState('')
  const [errorManual, setErrorManual] = useState<string | null>(null)

  const visibles = useMemo(() => filtrarActivos(opciones, busqueda), [opciones, busqueda])
  // La última fila es «Otro activo» cuando el campo lo permite.
  const total = visibles.length + (libre ? 1 : 0)
  const idOpcion = (i: number) => `${listId}-${i}`

  useClickOutside(raiz, () => cerrar(), abierto)
  useEffect(() => { if (modoManual) manual.current?.focus() }, [modoManual])

  function cerrar() {
    setAbierto(false); setModoManual(false); setBusqueda(''); setErrorManual(null)
  }
  function elegir(symbol: string) {
    onChange(symbol)
    cerrar()
    sinAbrir.current = true
    entrada.current?.focus()
    sinAbrir.current = false
  }
  function confirmarManual() {
    const s = simbolo.trim().toUpperCase()
    if (!simboloValido(s)) { setErrorManual('Escribe el símbolo con letras y cifras, hasta 20 (por ejemplo BTC).'); return }
    setSimbolo('')
    elegir(s)
  }

  function teclas(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!abierto) { setAbierto(true); setActiva(0) } else setActiva(a => Math.min(a + 1, Math.max(total - 1, 0))) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiva(a => Math.max(a - 1, 0)) }
    else if (e.key === 'Tab' && abierto && !modoManual) cerrar()
    else if (e.key === 'Escape' && abierto) { e.preventDefault(); e.stopPropagation(); cerrar() }
    else if (e.key === 'Enter' && abierto) {
      e.preventDefault()
      if (activa < visibles.length) elegir(visibles[activa].symbol)
      else if (libre) setModoManual(true)
    }
  }

  return (
    <div ref={raiz} className="relative">
      <div className="relative">
        <input ref={entrada} id={id} type="text" role="combobox" autoComplete="off" spellCheck={false}
          aria-expanded={abierto && !modoManual} aria-controls={abierto && !modoManual ? listId : undefined} aria-autocomplete="list" aria-label={label}
          aria-activedescendant={abierto && !modoManual && total > 0 ? idOpcion(activa) : undefined}
          placeholder="Buscar por símbolo o nombre" value={abierto ? busqueda : value}
          onFocus={() => { if (!sinAbrir.current) setAbierto(true) }} onClick={() => setAbierto(true)}
          onChange={e => { setBusqueda(e.target.value); setAbierto(true); setActiva(0) }}
          onKeyDown={teclas}
          className={`${fieldClasses()} h-11 text-base pr-9 ${abierto ? '' : 'mono tracking-wider'}`} />
        <button type="button" tabIndex={-1} aria-label={abierto ? 'Cerrar la lista de activos' : 'Abrir la lista de activos'}
          onClick={() => (abierto ? cerrar() : (setAbierto(true), entrada.current?.focus()))}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg">
          <ChevronDown size={14} aria-hidden="true" className={abierto ? 'rotate-180 transition-transform' : 'transition-transform'} />
        </button>
      </div>

      {abierto && (
        <div className="absolute z-50 top-full mt-1 left-0 right-0 rounded-lg border border-border bg-background-card shadow-xl overflow-hidden">
          {modoManual ? (
            <div className="p-3 space-y-2">
              <p className="text-sm text-warning-ink bg-warning/10 rounded-md px-3 py-2">
                Este activo no está en tu lista. Escribe su símbolo tal como lo usa el exchange; no se guardará nada hasta que confirmes la operación.
              </p>
              <label className="block text-sm font-medium text-fg" htmlFor={`${listId}-manual`}>Símbolo del activo</label>
              <div className="flex gap-2">
                <input ref={manual} id={`${listId}-manual`} type="text" value={simbolo} autoComplete="off" spellCheck={false}
                  onChange={e => { setSimbolo(e.target.value.toUpperCase()); setErrorManual(null) }}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); confirmarManual() } if (e.key === 'Escape') { e.stopPropagation(); setModoManual(false) } }}
                  aria-invalid={errorManual ? true : undefined} aria-describedby={errorManual ? `${listId}-error` : undefined}
                  className={`${fieldClasses('md', !!errorManual)} mono uppercase tracking-wider`} />
                <button type="button" onClick={confirmarManual}
                  className="shrink-0 px-3 py-2 rounded-lg text-sm font-medium bg-brand-solid text-on-brand">Usar este símbolo</button>
              </div>
              {errorManual && <p id={`${listId}-error`} role="alert" className="text-sm text-negative-ink">{errorManual}</p>}
              <button type="button" onClick={() => setModoManual(false)} className="text-sm text-brand-ink hover:underline">Volver a la lista</button>
            </div>
          ) : (
            <ul id={listId} role="listbox" aria-label={label} className="max-h-60 overflow-y-auto py-1">
              {total === 0 && <li role="presentation" className="px-3 py-3 text-sm text-fg-muted">{vacio ?? 'No hay activos que mostrar.'}</li>}
              {visibles.map((o, i) => (
                <li key={o.symbol} id={idOpcion(i)} role="option" aria-selected={o.symbol === value}
                  onMouseDown={e => e.preventDefault()} onClick={() => elegir(o.symbol)} onMouseEnter={() => setActiva(i)}
                  className={`flex items-center justify-between gap-3 px-3 py-2.5 text-base cursor-pointer ${i === activa ? 'bg-background-tertiary' : ''}`}>
                  <span className="min-w-0 truncate"><span className="mono font-medium text-fg">{o.symbol}</span>{o.name && o.name !== o.symbol && <span className="ml-2 text-fg-muted">{o.name}</span>}</span>
                  {o.saldo !== undefined && <span className="mono text-sm text-fg-muted shrink-0">{formatAmount(o.saldo)}</span>}
                </li>
              ))}
              {libre && (
                <li id={idOpcion(visibles.length)} role="option" aria-selected={false}
                  onMouseDown={e => e.preventDefault()} onClick={() => setModoManual(true)} onMouseEnter={() => setActiva(visibles.length)}
                  className={`px-3 py-2.5 text-base cursor-pointer border-t border-border/60 text-brand-ink ${activa === visibles.length ? 'bg-background-tertiary' : ''}`}>
                  Otro activo
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
