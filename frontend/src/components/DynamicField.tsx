import { useId, type ReactNode } from 'react'
import { Zap } from 'lucide-react'
import { type FieldDefinition } from '../api/portfolio'
import { WalletPicker } from './WalletPicker'
import { useWalletsResult } from '../hooks/useWallets'
import { fieldClasses, Dropdown, QueryError } from './ui'
import { AssetCombobox } from './nuevaOperacion/AssetCombobox'
import type { OpcionActivo } from './nuevaOperacion/activos'
import { getAppTimezone } from '../constants/timezone'
import { fromZonedInput, toZonedInput } from '../utils/zonedDateTime'

const baseInput = fieldClasses()

/** Renderiza el input adecuado (número, texto, fecha, wallet, select...) según `field.type`. */
export function DynamicField({ field, value, onChange, extra, activos }: {
  field: FieldDefinition; value: unknown; onChange: (val: unknown) => void
  /** Contenido bajo el campo, p. ej. el saldo y «Máx.» (#551). */
  extra?: ReactNode
  /** Opciones del selector de activo (#551); sin ellas, un campo de texto. `extra` reserva su hueco aunque sea null. */
  activos?: { opciones: readonly OpcionActivo[]; libre: boolean; vacio?: string }
}) {
  const { wallets, fallo: falloWallets } = useWalletsResult()
  // Etiqueta asociada a su campo (#378): antes no lo estaba y el lector de
  // pantalla anunciaba campos sin nombre.
  const id = useId()

  return (
    <div className="space-y-1">
      <label htmlFor={id} className="flex items-center gap-1.5 text-xs font-medium text-fg-muted">
        {field.label}
        {field.required
          ? <span className="text-negative text-xs"><span aria-hidden="true">*</span> obligatorio</span>
          : field.auto
          ? <span className="flex items-center gap-0.5 text-brand-ink bg-brand/10 px-1.5 py-0.5 rounded-lg text-xs">
              <Zap size={8} aria-hidden="true" /> auto
            </span>
          : <span className="text-fg-subtle text-xs">opcional</span>
        }
      </label>

      {field.type === 'number' && (
        <input
          id={id}
          type="number" step="any" min="0" required={field.required}
          placeholder={field.placeholder ?? ''}
          value={(value as number) ?? ''}
          onChange={e => onChange(e.target.value ? parseFloat(e.target.value) : '')}
          className={baseInput}
        />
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
        // Hora local de la app, no UTC ni la del navegador; con segundos (#378).
        <input
          id={id}
          type="datetime-local" required={field.required}
          step={1}
          value={value ? toZonedInput(value as string, getAppTimezone()) : ''}
          onChange={e => onChange(e.target.value ? fromZonedInput(e.target.value, getAppTimezone()) : '')}
          className={`${baseInput} scheme-dark`}
        />
      )}

      {field.type === 'asset' && activos && (
        <AssetCombobox id={id} label={field.label} value={(value as string) ?? ''} onChange={onChange} opciones={activos.opciones} libre={activos.libre} vacio={activos.vacio} />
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

      {field.type === 'wallet' && (
        falloWallets
          ? <QueryError what="tus wallets" error={falloWallets.error} onRetry={falloWallets.retry} className="py-4 rounded-xl border border-border" />
          : <WalletPicker id={id} label={field.label} wallets={wallets} value={value as string} onChange={onChange} />
      )}

      {field.type === 'select' && field.options && (
        <Dropdown id={id} label={field.label} value={(value as string) ?? ''} onChange={onChange} className="w-full"
          options={[{ value: '', label: 'Seleccionar...' }, ...field.options.map(opt => ({ value: opt.value, label: opt.label }))]} />
      )}

      {extra !== undefined && <div className="min-h-5">{extra}</div>}

      {field.hint && <p className="text-xs text-fg-subtle leading-tight">{field.hint}</p>}
    </div>
  )
}
