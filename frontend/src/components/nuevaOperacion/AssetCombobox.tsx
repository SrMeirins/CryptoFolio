import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, Loader2, Search } from 'lucide-react'
import { fieldClasses } from '../ui'
import { CAMPO, CAMPO_AVISO } from './estilos'
import { portfolioApi, type ActivoCatalogo } from '../../api/portfolio'
import { useClickOutside } from '../../hooks/useClickOutside'
import { formatAmount } from '../../utils/format'
import { filtrarActivos, simboloValido, type OpcionActivo } from './activos'

/**
 * Selector de activo (#551): combobox accesible (patrón WAI-ARIA con lista) con
 * búsqueda en local por símbolo y nombre. No consulta nada al escribir: el valor
 * solo cambia al elegir una opción. «Otro activo» abre, en la misma lista, un
 * símbolo a mano que se valida al confirmar. En las salidas (`libre` falso) solo
 * se ofrecen las opciones dadas, con su saldo. Con `catalogo`, si lo buscado no
 * está en la lista, «Buscar en el catálogo» hace una sola consulta a CoinGecko
 * a través del backend (#677) y muestra símbolo, nombre e identificador; el
 * activo elegido no se guarda hasta confirmar la operación.
 */
export function AssetCombobox({ id, label, value, onChange, opciones, libre, vacio, catalogo = false, aviso }: {
  id: string
  label: string
  value: string
  /** `catalogo`: el activo elegido en el catálogo de CoinGecko, si viene de ahí. */
  onChange: (symbol: string, catalogo?: ActivoCatalogo) => void
  opciones: readonly OpcionActivo[]
  /** Permite «Otro activo» (símbolo a mano). */
  libre: boolean
  /** Texto cuando no hay opciones (p. ej. falta elegir la wallet). */
  vacio?: string
  /** Ofrece buscar en el catálogo de CoinGecko lo que no está en la lista (#677). */
  catalogo?: boolean
  /** Id de un aviso que no bloquea, asociado al campo (#551). */
  aviso?: string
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

  const [cat, setCat] = useState<{ q: string; estado: 'buscando' | 'ok' | 'error'; resultados: ActivoCatalogo[]; error?: string } | null>(null)

  const visibles = useMemo(() => filtrarActivos(opciones, busqueda), [opciones, busqueda])
  // Resultados del catálogo de la búsqueda actual (no de una anterior).
  const deCatalogo = cat && cat.q === busqueda.trim() && cat.estado === 'ok' ? cat.resultados : []
  const puedeBuscar = catalogo && libre && busqueda.trim().length > 0 && !(cat && cat.q === busqueda.trim() && cat.estado !== 'error')
  // Filas: activos locales, resultados del catálogo, «Buscar en el catálogo» y «Otro activo».
  const filas: ({ tipo: 'local'; i: number } | { tipo: 'catalogo'; i: number } | { tipo: 'buscar' } | { tipo: 'otro' })[] = [
    ...visibles.map((_, i) => ({ tipo: 'local' as const, i })),
    ...deCatalogo.map((_, i) => ({ tipo: 'catalogo' as const, i })),
    ...(puedeBuscar ? [{ tipo: 'buscar' as const }] : []),
    ...(libre ? [{ tipo: 'otro' as const }] : []),
  ]
  const total = filas.length
  const idOpcion = (i: number) => `${listId}-${i}`

  async function buscarEnCatalogo() {
    const q = busqueda.trim()
    if (!q) return
    setCat({ q, estado: 'buscando', resultados: [] })
    try {
      const r = await portfolioApi.buscarCatalogo(q)
      setCat({ q, estado: 'ok', resultados: r.resultados })
      setActiva(visibles.length)
    } catch (e) {
      setCat({ q, estado: 'error', resultados: [], error: e instanceof Error ? e.message : 'El catálogo no responde ahora.' })
    }
  }
  function activar(i: number) {
    const f = filas[i]
    if (!f) return
    if (f.tipo === 'local') elegir(visibles[f.i].symbol)
    else if (f.tipo === 'catalogo') elegir(deCatalogo[f.i].symbol, deCatalogo[f.i])
    else if (f.tipo === 'buscar') void buscarEnCatalogo()
    else { if (simboloValido(busqueda.trim().toUpperCase())) setSimbolo(busqueda.trim().toUpperCase()); setModoManual(true) }
  }

  useClickOutside(raiz, () => cerrar(), abierto)
  useEffect(() => { if (modoManual) manual.current?.focus() }, [modoManual])

  function cerrar() {
    setAbierto(false); setModoManual(false); setBusqueda(''); setErrorManual(null)
  }
  function elegir(symbol: string, delCatalogo?: ActivoCatalogo) {
    onChange(symbol, delCatalogo)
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
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!abierto) { setAbierto(true); setActiva(0) } else setActiva(a => Math.min(Math.max(a + 1, 0), Math.max(total - 1, 0))) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiva(a => Math.max(a - 1, 0)) }
    else if (e.key === 'Tab' && abierto && !modoManual) cerrar()
    else if (e.key === 'Escape' && abierto) { e.preventDefault(); e.stopPropagation(); cerrar() }
    else if (e.key === 'Enter' && abierto) {
      e.preventDefault()
      activar(Math.max(activa, 0))
    }
  }

  return (
    <div ref={raiz} className="relative">
      <div className="relative">
        <input ref={entrada} id={id} type="text" role="combobox" autoComplete="off" spellCheck={false}
          aria-expanded={abierto && !modoManual} aria-controls={abierto && !modoManual ? listId : undefined} aria-autocomplete="list" aria-label={label}
          aria-activedescendant={abierto && !modoManual && total > 0 && activa >= 0 ? idOpcion(activa) : undefined}
          placeholder="Buscar por símbolo o nombre" value={abierto ? busqueda : value}
          onFocus={() => { if (!sinAbrir.current) { setAbierto(true); setActiva(-1) } }} onClick={() => { if (!abierto) setActiva(-1); setAbierto(true) }}
          onChange={e => { setBusqueda(e.target.value); setAbierto(true); setActiva(0) }}
          onKeyDown={teclas} aria-describedby={aviso}
          className={`${fieldClasses('md', false, `${CAMPO} ${aviso ? CAMPO_AVISO : ''}`)} h-11 text-base pr-9 ${abierto ? '' : 'mono tracking-wider'}`} />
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
              {visibles.length === 0 && deCatalogo.length === 0 && <li role="presentation" className="px-3 py-3 text-sm text-fg-muted">{busqueda.trim() && libre ? `Ninguno de tus activos coincide con «${busqueda.trim()}».` : (vacio ?? 'No hay activos que mostrar.')}</li>}
              {visibles.map((o, i) => (
                <li key={o.symbol} id={idOpcion(i)} role="option" aria-selected={o.symbol === value}
                  onMouseDown={e => e.preventDefault()} onClick={() => activar(i)} onMouseEnter={() => setActiva(i)}
                  className={`flex items-center justify-between gap-3 px-3 py-2.5 text-base cursor-pointer ${i === activa ? 'bg-background-tertiary' : ''}`}>
                  <span className="min-w-0 truncate"><span className="mono font-medium text-fg">{o.symbol}</span>{o.name && o.name !== o.symbol && <span className="ml-2 text-fg-muted">{o.name}</span>}</span>
                  {o.saldo !== undefined && <span className="mono text-sm text-fg-muted shrink-0">{formatAmount(o.saldo)}</span>}
                </li>
              ))}
              {deCatalogo.length > 0 && <li role="presentation" className="px-3 pt-2 pb-1 text-xs font-medium text-fg-muted border-t border-border/60">En el catálogo de CoinGecko</li>}
              {deCatalogo.map((o, j) => {
                const i = visibles.length + j
                return (
                  <li key={o.id} id={idOpcion(i)} role="option" aria-selected={false}
                    onMouseDown={e => e.preventDefault()} onClick={() => activar(i)} onMouseEnter={() => setActiva(i)}
                    className={`px-3 py-2 cursor-pointer ${i === activa ? 'bg-background-tertiary' : ''}`}>
                    {/* Dos líneas: símbolo y nombre; debajo, el identificador y el puesto, que distinguen los repetidos. */}
                    <span className="block truncate text-base"><span className="mono font-medium text-fg">{o.symbol}</span><span className="ml-2 text-fg-muted">{o.name}</span></span>
                    <span className="block truncate mono text-xs text-fg-muted">{o.id}{o.rank ? ` · n.º ${o.rank} por capitalización` : ''}</span>
                  </li>
                )
              })}
              {cat && cat.q === busqueda.trim() && cat.estado === 'ok' && deCatalogo.length === 0 && (
                <li role="presentation" className="px-3 py-2.5 text-sm text-fg-muted border-t border-border/60">El catálogo no tiene «{cat.q}». Prueba con el nombre completo o escribe el símbolo.</li>
              )}
              {cat && cat.q === busqueda.trim() && cat.estado === 'buscando' && (
                <li role="presentation" aria-live="polite" className="flex items-center gap-2 px-3 py-2.5 text-sm text-fg-muted border-t border-border/60">
                  <Loader2 size={14} aria-hidden="true" className="animate-spin" /> Buscando «{cat.q}» en el catálogo...
                </li>
              )}
              {cat && cat.q === busqueda.trim() && cat.estado === 'error' && (
                <li role="alert" className="px-3 py-2.5 text-sm text-warning-ink border-t border-border/60">{cat.error}</li>
              )}
              {filas.map((f, i) => (f.tipo === 'buscar' ? (
                <li key="buscar" id={idOpcion(i)} role="option" aria-selected={false}
                  onMouseDown={e => e.preventDefault()} onClick={() => activar(i)} onMouseEnter={() => setActiva(i)}
                  className={`flex items-center gap-2 px-3 py-2.5 text-base cursor-pointer border-t border-border/60 text-brand-ink ${i === activa ? 'bg-background-tertiary' : ''}`}>
                  <Search size={14} aria-hidden="true" /> Buscar «{busqueda.trim()}» en el catálogo de CoinGecko
                </li>
              ) : f.tipo === 'otro' ? (
                <li key="otro" id={idOpcion(i)} role="option" aria-selected={false}
                  onMouseDown={e => e.preventDefault()} onClick={() => activar(i)} onMouseEnter={() => setActiva(i)}
                  className={`px-3 py-2.5 text-base cursor-pointer border-t border-border/60 text-brand-ink ${i === activa ? 'bg-background-tertiary' : ''}`}>
                  Otro activo (escribir el símbolo)
                </li>
              ) : null))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
