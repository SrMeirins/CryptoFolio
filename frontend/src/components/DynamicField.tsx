import { useId, type ReactNode } from 'react'
import { InfoTooltip } from './InfoTooltip'
import { type FieldDefinition } from '../api/portfolio'
import { WalletPicker } from './WalletPicker'
import { useWalletsResult } from '../hooks/useWallets'
import { fieldClasses, Dropdown, QueryError } from './ui'
import { Switch } from './ui/Switch'
import { AssetCombobox } from './nuevaOperacion/AssetCombobox'
import type { OpcionActivo } from './nuevaOperacion/activos'
import { WalletSelect } from './nuevaOperacion/WalletSelect'
import type { OpcionWallet } from './nuevaOperacion/opcionesWallet'
import type { ActivoCatalogo } from '../api/portfolio'
import { getAppTimezone } from '../constants/timezone'
import { fromZonedInput, toZonedInput } from '../utils/zonedDateTime'
import { CAMPO, CAMPO_AVISO } from './nuevaOperacion/estilos'

/** Renderiza el input adecuado (número, texto, fecha, wallet, select...) según `field.type`. */
export function DynamicField({ field, value, onChange, extra, activos, wallets: walletsOpc, sufijo, accesorio, aviso, describedBy }: {
  field: FieldDefinition; value: unknown; onChange: (val: unknown) => void
  /** Contenido bajo el campo, p. ej. el saldo y «Máx.» (#551). */
  extra?: ReactNode
  /** Opciones del selector de activo (#551); sin ellas, un campo de texto. `extra` reserva su hueco aunque sea null. */
  activos?: { opciones: readonly OpcionActivo[]; libre: boolean; vacio?: string; catalogo?: boolean; onCatalogo?: (a: ActivoCatalogo | undefined) => void }
  /** Opciones del selector de wallet de «Nueva operación» (#551), con saldo y búsqueda; sin ellas, el selector simple. */
  wallets?: { opciones: readonly OpcionWallet[]; activo?: string }
  /** Unidad a la derecha de un número (el activo, EUR). */
  sufijo?: string
  /** Acción junto a la etiqueta (p. ej. «Ahora» en la fecha). Con null se reserva su hueco aunque no haya acción. */
  accesorio?: ReactNode
  /** Id del aviso que no bloquea (p. ej. saldo insuficiente, #551): marca el campo y lo asocia con aria-describedby. */
  aviso?: string
  /** Id de un texto de ayuda bajo el campo (p. ej. el precio del día), que se asocia con aria-describedby. */
  describedBy?: string
}) {
  const { wallets, fallo: falloWallets } = useWalletsResult()
  // Etiqueta asociada a su campo (#378): antes no lo estaba y el lector de
  // pantalla anunciaba campos sin nombre.
  const id = useId()
  const baseInput = fieldClasses('md', false, `h-11 text-base ${CAMPO} ${aviso ? CAMPO_AVISO : ''}`)

  return (
    <div className="space-y-1">
      {/* Fila de la etiqueta de alto fijo: las dos columnas alinean sus campos aunque una tenga acción. */}
      <div className={`flex items-center gap-1.5 min-h-8 ${accesorio !== undefined ? 'max-sm:min-h-11' : ''}`}>
        <label htmlFor={id} className="text-sm font-medium text-fg">
          {field.label}
          {field.required && <><span aria-hidden="true" className="text-negative-ink"> *</span><span className="sr-only"> (obligatorio)</span></>}
        </label>
        {/* La explicación larga va a la ayuda «?», no bajo el campo. */}
        {field.hint && <InfoTooltip grande label={`Ayuda: ${field.label}`} direction="up"><p>{field.hint}</p></InfoTooltip>}
        {accesorio && <div className="ml-auto">{accesorio}</div>}
      </div>

      {field.type === 'number' && (
        <div className="relative">
          <input
            id={id}
            type="number" step="any" min="0" required={field.required} inputMode="decimal"
            placeholder={field.placeholder ?? ''}
            value={(value as number) ?? ''}
            onChange={e => onChange(e.target.value ? parseFloat(e.target.value) : '')}
            aria-describedby={[aviso, describedBy].filter(Boolean).join(' ') || undefined}
            className={`${baseInput} mono ${sufijo ? 'pr-16 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none' : ''}`}
          />
          {sufijo && <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 mono text-sm text-fg-muted">{sufijo}</span>}
        </div>
      )}

      {field.type === 'boolean' && (
        <div className="flex items-center h-11"><Switch id={id} checked={value === true} onChange={onChange} /></div>
      )}

      {field.type === 'text' && (
        <input
          id={id}
          type="text" required={field.required}
          placeholder={field.placeholder ?? ''}
          value={(value as string) ?? ''}
          onChange={e => onChange(e.target.value)}
          className={baseInput}
        />
      )}

      {field.type === 'datetime' && (
        // Hora local de la app, no UTC ni la del navegador (#378); en horas y minutos (#551).
        <input
          id={id}
          type="datetime-local" required={field.required}
          step={60}
          value={value ? toZonedInput(value as string, getAppTimezone()).slice(0, 16) : ''}
          onChange={e => onChange(e.target.value ? fromZonedInput(e.target.value, getAppTimezone()) : '')}
          className={`${baseInput} scheme-dark`}
        />
      )}

      {field.type === 'asset' && activos && (
        <AssetCombobox id={id} label={field.label} value={(value as string) ?? ''} opciones={activos.opciones} libre={activos.libre} vacio={activos.vacio}
          catalogo={activos.catalogo} aviso={aviso} onChange={(s, c) => { onChange(s); activos.onCatalogo?.(c) }} />
      )}

      {field.type === 'asset' && !activos && (
        <input
          id={id}
          type="text" required={field.required}
          placeholder={field.placeholder ?? 'BTC, ETH, XRP...'}
          value={(value as string) ?? ''}
          onChange={e => onChange(e.target.value.toUpperCase())}
          className={`${baseInput} mono uppercase tracking-wider`}
        />
      )}

      {field.type === 'wallet' && walletsOpc && (
        <WalletSelect id={id} label={field.label} value={(value as string) ?? ''} onChange={onChange} opciones={walletsOpc.opciones} activo={walletsOpc.activo} aviso={aviso} />
      )}

      {field.type === 'wallet' && !walletsOpc && (
        falloWallets
          ? <QueryError what="tus wallets" error={falloWallets.error} onRetry={falloWallets.retry} className="py-4 rounded-xl border border-border" />
          : <WalletPicker id={id} label={field.label} wallets={wallets} value={value as string} onChange={onChange} />
      )}

      {field.type === 'select' && field.options && (
        <Dropdown id={id} label={field.label} value={(value as string) ?? ''} onChange={onChange} className="w-full"
          options={[{ value: '', label: 'Seleccionar...' }, ...field.options.map(opt => ({ value: opt.value, label: opt.label }))]} />
      )}

      {extra !== undefined && <div className="min-h-8">{extra}</div>}

    </div>
  )
}
