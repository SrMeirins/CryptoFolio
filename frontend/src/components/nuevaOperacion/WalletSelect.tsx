import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, Globe } from 'lucide-react'
import { fieldClasses } from '../ui'
import { CAMPO, CAMPO_AVISO } from './estilos'
import { useClickOutside } from '../../hooks/useClickOutside'
import { formatAmount } from '../../utils/format'
import { DESTINO_EXTERNO } from '../manualTxData'
import type { OpcionWallet } from './opcionesWallet'
import { normalizar } from './tiposOperacion'

/**
 * Selector de wallet de «Nueva operación» (#551): combobox con búsqueda por
 * nombre y, si hay activo elegido, su saldo en cada wallet. Accesible con
 * teclado (flechas, Intro, Escape y Tab), como el selector de activo.
 */
export function WalletSelect({ id, label, value, onChange, opciones, activo, aviso }: {
  id: string; label: string; value: string; onChange: (v: string) => void
  opciones: readonly OpcionWallet[]
  /** Símbolo del activo cuyo saldo se muestra. */
  activo?: string
  /** Id de un aviso que no bloquea, asociado al campo (#551). */
  aviso?: string
}) {
  const listId = useId()
  const raiz = useRef<HTMLDivElement>(null)
  const entrada = useRef<HTMLInputElement>(null)
  const sinAbrir = useRef(false)
  const [abierto, setAbierto] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const [activa, setActiva] = useState(0)
  const elegida = opciones.find(o => o.id === value)
  const visibles = useMemo(() => {
    const q = normalizar(busqueda)
    return q ? opciones.filter(o => normalizar(o.nombre).includes(q)) : [...opciones]
  }, [opciones, busqueda])

  useClickOutside(raiz, () => cerrar(), abierto)
  function cerrar() { setAbierto(false); setBusqueda('') }
  function elegir(v: string) {
    onChange(v); cerrar()
    sinAbrir.current = true; entrada.current?.focus(); sinAbrir.current = false
  }
  function teclas(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!abierto) { setAbierto(true); setActiva(0) } else setActiva(a => Math.min(Math.max(a + 1, 0), Math.max(visibles.length - 1, 0))) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiva(a => Math.max(a - 1, 0)) }
    else if (e.key === 'Tab' && abierto) cerrar()
    else if (e.key === 'Escape' && abierto) { e.preventDefault(); e.stopPropagation(); cerrar() }
    else if (e.key === 'Enter' && abierto) { e.preventDefault(); const o = visibles[Math.max(activa, 0)]; if (o) elegir(o.id) }
  }
  // Solo el saldo que hay: una wallet vacía se atenúa en vez de repetir «0 BTC» (#551).
  const conSaldo = (o: OpcionWallet) => o.saldo !== null && o.saldo > 1e-9
  const saldoTxt = (o: OpcionWallet) => (conSaldo(o) && activo ? `${formatAmount(o.saldo as number)} ${activo}` : null)
  const vacia = (o: OpcionWallet) => !!activo && o.saldo !== null && !conSaldo(o)

  return (
    <div ref={raiz} className="relative">
      <div className="relative">
        {!abierto && elegida && (
          <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full"
            style={elegida.color ? { backgroundColor: elegida.color } : undefined}>{!elegida.color && <Globe size={10} className="text-fg-subtle" />}</span>
        )}
        <input ref={entrada} id={id} type="text" role="combobox" autoComplete="off" spellCheck={false}
          aria-expanded={abierto} aria-controls={abierto ? listId : undefined} aria-autocomplete="list" aria-label={label}
          aria-activedescendant={abierto && activa >= 0 && visibles.length > 0 ? `${listId}-${activa}` : undefined}
          placeholder={abierto ? 'Buscar wallet' : 'Elige una wallet'}
          value={abierto ? busqueda : (elegida?.nombre ?? '')}
          onFocus={() => { if (!sinAbrir.current) { setAbierto(true); setActiva(-1) } }} onClick={() => { if (!abierto) setActiva(-1); setAbierto(true) }}
          onChange={e => { setBusqueda(e.target.value); setAbierto(true); setActiva(0) }}
          onKeyDown={teclas} aria-describedby={aviso}
          className={`${fieldClasses('md', false, `${CAMPO} ${aviso ? CAMPO_AVISO : ''}`)} h-11 text-base truncate ${!abierto && elegida ? 'pl-8' : ''} pr-9`} />
        <button type="button" tabIndex={-1} aria-label={abierto ? 'Cerrar la lista de wallets' : 'Abrir la lista de wallets'}
          onClick={() => (abierto ? cerrar() : (setAbierto(true), entrada.current?.focus()))}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-subtle hover:text-fg">
          <ChevronDown size={14} aria-hidden="true" className={abierto ? 'rotate-180 transition-transform' : 'transition-transform'} />
        </button>
      </div>
      {abierto && (
        <ul id={listId} role="listbox" aria-label={label}
          className="absolute z-50 top-full mt-1 left-0 right-0 max-h-64 overflow-y-auto py-1 rounded-lg border border-border bg-background-card shadow-xl">
          {visibles.length === 0 && <li role="presentation" className="px-3 py-3 text-sm text-fg-muted">Ninguna wallet coincide.</li>}
          {visibles.map((o, i) => (
            <li key={o.id} id={`${listId}-${i}`} role="option" aria-selected={o.id === value}
              onMouseDown={e => e.preventDefault()} onClick={() => elegir(o.id)} onMouseEnter={() => setActiva(i)}
              className={`flex items-center gap-2.5 px-3 py-2.5 cursor-pointer ${i === activa ? 'bg-background-tertiary' : ''} ${o.id === DESTINO_EXTERNO ? 'border-t border-border/60' : ''}`}>
              {o.color
                ? <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: o.color }} />
                : <Globe size={14} aria-hidden="true" className="shrink-0 text-fg-subtle" />}
              <span className={`min-w-0 flex-1 break-words text-base ${vacia(o) ? 'text-fg-muted' : 'text-fg'}`}>
                {o.nombre}
                {o.id === DESTINO_EXTERNO && <span className="block text-sm text-fg-muted">{o.tipo}</span>}
                {vacia(o) && <span className="sr-only">, sin saldo de {activo}</span>}
              </span>
              {saldoTxt(o) && <span className="mono text-sm shrink-0 text-fg">{saldoTxt(o)}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
